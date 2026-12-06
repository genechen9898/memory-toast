/**
 * 驗證 Firebase Authentication 的 ID Token（匿名登入也會發出 ID Token）。
 * 依 Firebase 官方規格：RS256、kid 對應 Google 公鑰、iss / aud 為專案、未過期、sub 為 uid。
 */
const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwksCache = null; // { keys: Map<kid, CryptoKey>, exp }

const dec = new TextDecoder();
function b64urlToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}
const parsePart = (s) => JSON.parse(dec.decode(b64urlToBytes(s)));

async function getKeys() {
  const now = Date.now();
  if (jwksCache && jwksCache.exp > now) return jwksCache.keys;
  const r = await fetch(JWKS_URL);
  if (!r.ok) throw new Error('無法取得驗證公鑰');
  const maxAge = Number((r.headers.get('cache-control') || '').match(/max-age=(\d+)/)?.[1] || 3600);
  const { keys } = await r.json();
  const map = new Map();
  for (const jwk of keys) {
    map.set(jwk.kid, await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  jwksCache = { keys: map, exp: now + maxAge * 1000 };
  return map;
}

export class AuthError extends Error {}

/**
 * @returns {Promise<string>} uid
 */
export async function verifyIdToken(token, { projectId, emulator }) {
  if (!token || token.split('.').length !== 3) throw new AuthError('缺少登入憑證');
  const [h, p, s] = token.split('.');
  let header;
  let payload;
  try {
    header = parsePart(h);
    payload = parsePart(p);
  } catch {
    throw new AuthError('登入憑證格式錯誤');
  }
  const now = Math.floor(Date.now() / 1000);
  if (emulator) {
    // Auth Emulator 發出未簽章的 token（alg: none），只在模擬器模式接受
    if (payload.aud !== projectId || !payload.sub) throw new AuthError('登入憑證無效');
    return payload.sub;
  }
  if (header.alg !== 'RS256' || !header.kid) throw new AuthError('登入憑證無效');
  if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) throw new AuthError('登入憑證不屬於這個專案');
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) throw new AuthError('登入憑證無效');
  if (payload.exp < now - 30 || payload.iat > now + 300) throw new AuthError('登入憑證已過期，請重新整理頁面');
  const keys = await getKeys();
  let key = keys.get(header.kid);
  if (!key) {
    jwksCache = null; // 公鑰可能已輪替
    key = (await getKeys()).get(header.kid);
  }
  if (!key) throw new AuthError('登入憑證無效');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new AuthError('登入憑證簽章錯誤');
  return payload.sub;
}
