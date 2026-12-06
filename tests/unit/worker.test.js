// Cloudflare Worker：ID Token 驗證、CORS、模擬器模式防護
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { verifyIdToken } from '../../worker/src/auth.js';
import worker from '../../worker/src/index.js';

const PROJECT = 'my-trio';
const enc = new TextEncoder();
const b64url = (buf) => Buffer.from(buf).toString('base64url');
let keyPair;
let otherPair;
let jwk;
const realFetch = globalThis.fetch;

before(async () => {
  const alg = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  keyPair = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  otherPair = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  jwk = { ...(await crypto.subtle.exportKey('jwk', keyPair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  // 模擬 Google 公鑰端點
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'max-age=3600' } });
    }
    return realFetch(url, opts);
  };
});
after(() => (globalThis.fetch = realFetch));

async function makeToken(claims = {}, { kid = 'k1', alg = 'RS256', key } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(enc.encode(JSON.stringify({ alg, kid, typ: 'JWT' })));
  const payload = b64url(enc.encode(JSON.stringify({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'uid123', iat: now - 10, exp: now + 3600, ...claims })));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key || keyPair.privateKey, enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(sig)}`;
}

test('ID Token：正確的 token 取得 uid', async () => {
  assert.equal(await verifyIdToken(await makeToken(), { projectId: PROJECT, emulator: false }), 'uid123');
});

test('ID Token：拒絕其他專案、過期、偽造簽章、未知 kid、未簽章', async () => {
  const opt = { projectId: PROJECT, emulator: false };
  await assert.rejects(verifyIdToken(await makeToken({ aud: 'other' }), opt), /不屬於/);
  await assert.rejects(verifyIdToken(await makeToken({ iss: 'https://evil.example' }), opt), /不屬於/);
  await assert.rejects(verifyIdToken(await makeToken({ exp: Math.floor(Date.now() / 1000) - 600 }), opt), /過期/);
  await assert.rejects(verifyIdToken(await makeToken({}, { key: otherPair.privateKey }), opt), /簽章/);
  await assert.rejects(verifyIdToken(await makeToken({}, { kid: 'nope' }), opt), /無效/);
  const t = await makeToken();
  const [h, , s] = t.split('.');
  const forged = b64url(enc.encode(JSON.stringify({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'victim', iat: 1, exp: 9999999999 })));
  await assert.rejects(verifyIdToken(`${h}.${forged}.${s}`, opt), /簽章/, '竄改 uid 會被發現');
  const none = `${b64url(enc.encode('{"alg":"none"}'))}.${b64url(enc.encode(JSON.stringify({ aud: PROJECT, sub: 'x' })))}.`;
  await assert.rejects(verifyIdToken(none, opt), /無效/, '正式模式拒絕未簽章 token');
  await assert.rejects(verifyIdToken('', opt), /缺少/);
});

const env = (extra = {}) => ({ FIREBASE_PROJECT_ID: PROJECT, DATABASE_URL: 'https://my-trio-default-rtdb.asia-southeast1.firebasedatabase.app', ALLOWED_ORIGINS: 'https://me.github.io', EMULATOR: 'false', FIREBASE_SERVICE_ACCOUNT: '{"client_email":"x","private_key":"y"}', ...extra });
const post = (headers, body = '{"op":"ping"}') => new Request('https://api.example/api', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });

test('Worker：未授權的來源網站被拒（CORS）', async () => {
  const r = await worker.fetch(post({ origin: 'https://evil.example' }), env(), {});
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  const pre = await worker.fetch(new Request('https://api.example/api', { method: 'OPTIONS', headers: { origin: 'https://me.github.io' } }), env(), {});
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://me.github.io');
});

test('Worker：沒有或錯誤的登入憑證回傳 401', async () => {
  const r = await worker.fetch(post({ origin: 'https://me.github.io' }), env(), {});
  assert.equal(r.status, 401);
  const r2 = await worker.fetch(post({ origin: 'https://me.github.io', authorization: 'Bearer abc.def.ghi' }), env(), {});
  assert.equal(r2.status, 401);
});

test('Worker：EMULATOR=true 但資料庫不是本機時，仍拒絕未簽章 token', async () => {
  const none = `${b64url(enc.encode('{"alg":"none"}'))}.${b64url(enc.encode(JSON.stringify({ aud: PROJECT, sub: 'x' })))}.`;
  const r = await worker.fetch(post({ origin: 'https://me.github.io', authorization: `Bearer ${none}` }), env({ EMULATOR: 'true' }), {});
  assert.equal(r.status, 401);
});

test('Worker：請求內容過大被拒', async () => {
  const r = await worker.fetch(post({ origin: 'https://me.github.io' }, JSON.stringify({ op: 'ping', x: 'a'.repeat(20000) })), env(), {});
  assert.equal(r.status, 400);
});

test('Worker：同一 IP 呼叫太頻繁時回傳 429，且不會去驗證登入或碰資料庫', async () => {
  const seen = [];
  const limiter = (allow) => ({ limit: async ({ key }) => (seen.push(key), { success: allow }) });
  const blocked = await worker.fetch(post({ origin: 'https://me.github.io', 'cf-connecting-ip': '203.0.113.9' }), env({ IP_LIMITER: limiter(false) }), {});
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error.message, /太頻繁/);
  assert.deepEqual(seen, ['203.0.113.9']);
  // 沒超過時照常往下走（沒有登入憑證 → 401）
  const ok = await worker.fetch(post({ origin: 'https://me.github.io', 'cf-connecting-ip': '203.0.113.9' }), env({ IP_LIMITER: limiter(true) }), {});
  assert.equal(ok.status, 401);
});
