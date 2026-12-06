/**
 * Firebase Realtime Database REST 介面（Cloudflare Workers 版的「Admin」存取）。
 *
 * - 正式環境：以服務帳戶（Worker 加密 Secret）換取 OAuth access token，具管理權限、不受安全規則限制。
 * - 模擬器：使用 `Authorization: Bearer owner`。
 * - 交易：GET 取得 ETag，PUT 時帶 if-match；被別人搶先寫入會收到 412，自動以最新資料重試。
 */

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlStr = (s) => b64url(enc.encode(s));

let cachedToken = null; // { token, exp }（同一個 Worker 執行個體內重複使用）

function pemToDer(pem) {
  const body = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function serviceAccountToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.exp - 300 > now) return cachedToken.token;
  const header = b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64urlStr(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  );
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${header}.${claims}`));
  const jwt = `${header}.${claims}.${b64url(sig)}`;
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${jwt}`,
  });
  if (!r.ok) throw new Error(`無法取得資料庫存取權杖：${r.status}`);
  const j = await r.json();
  cachedToken = { token: j.access_token, exp: now + (j.expires_in || 3600) };
  return cachedToken.token;
}

/**
 * @param {{ databaseUrl: string, emulator: boolean, serviceAccount?: object }} cfg
 */
export function createRtdb(cfg) {
  const base = new URL(cfg.databaseUrl);
  const ns = base.searchParams.get('ns'); // 模擬器使用 ?ns=
  const origin = `${base.protocol}//${base.host}`;

  async function headers(extra = {}) {
    const h = { 'content-type': 'application/json', ...extra };
    if (cfg.emulator) h.authorization = 'Bearer owner';
    else h.authorization = `Bearer ${await serviceAccountToken(cfg.serviceAccount)}`;
    return h;
  }
  function url(path, params = {}) {
    const clean = String(path || '').replace(/^\/+|\/+$/g, '');
    const u = new URL(`${origin}/${clean}${clean ? '' : ''}.json`);
    if (ns) u.searchParams.set('ns', ns);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return u.toString();
  }
  async function req(method, path, body, params, extraHeaders) {
    const r = await fetch(url(path, params), { method, headers: await headers(extraHeaders), body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok && r.status !== 412) throw new Error(`資料庫錯誤 ${r.status} ${method} ${path}: ${(await r.text()).slice(0, 200)}`);
    return r;
  }

  return {
    async get(path) {
      return (await req('GET', path)).json();
    },
    async set(path, value) {
      await req('PUT', path, value, { print: 'silent' });
    },
    /** 多路徑原子更新（鍵為相對於根的路徑，值 null 代表刪除） */
    async update(updates) {
      if (!Object.keys(updates).length) return;
      await req('PATCH', '', updates, { print: 'silent' });
    },
    async push(path, value) {
      return (await req('POST', path, value)).json();
    },
    async query(path, params) {
      return (await req('GET', path, undefined, params)).json();
    },
    /**
     * 交易：fn(目前值) 回傳新值；回傳 undefined 代表放棄。
     * @returns {{ committed: boolean, value: any }}
     */
    async transaction(path, fn, maxRetries = 25) {
      let r = await req('GET', path, undefined, {}, { 'X-Firebase-ETag': 'true' });
      for (let i = 0; i < maxRetries; i++) {
        const etag = r.headers.get('etag');
        const current = await r.json();
        const next = fn(current === undefined ? null : current);
        if (next === undefined) return { committed: false, value: current };
        const w = await req('PUT', path, next, {}, { 'if-match': etag, 'X-Firebase-ETag': 'true' });
        if (w.status !== 412) {
          await w.text();
          return { committed: true, value: next };
        }
        r = w; // 412 回應內含最新的值與 ETag
      }
      throw new Error('資料庫交易衝突過多');
    },
  };
}
