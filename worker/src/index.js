/**
 * Cloudflare Worker 進入點：記憶烤吐司的可信任後端（免費方案）。
 *
 *   POST /api   標頭 Authorization: Bearer <Firebase ID Token>，內容 { op, ...資料 }
 *   GET  /health
 *   Cron        每日清除過期房間
 *
 * 環境變數（wrangler.toml [vars]）：FIREBASE_PROJECT_ID、DATABASE_URL、ALLOWED_ORIGINS、ROOM_RETENTION_DAYS、HOST_GRACE_MS
 * 加密 Secret（wrangler secret put）：FIREBASE_SERVICE_ACCOUNT（服務帳戶 JSON，絕不放進前端）
 */
import { createRtdb } from './rtdb.js';
import { verifyIdToken, AuthError } from './auth.js';
import { createBackend, HTTP_STATUS, ApiError } from './core.js';

const MAX_BODY = 16 * 1024;

function setup(env) {
  const dbUrl = new URL(env.DATABASE_URL);
  const isLocalDb = ['127.0.0.1', 'localhost'].includes(dbUrl.hostname);
  // 模擬器模式只在資料庫網址是本機時才允許，避免正式環境被誤設為接受未簽章 token
  const emulator = env.EMULATOR === 'true' && isLocalDb;
  if (!emulator && !env.FIREBASE_SERVICE_ACCOUNT) throw new Error('缺少 FIREBASE_SERVICE_ACCOUNT secret');
  const serviceAccount = emulator ? null : JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const db = createRtdb({ databaseUrl: env.DATABASE_URL, emulator, serviceAccount });
  const backend = createBackend(db, {
    retentionDays: Number(env.ROOM_RETENTION_DAYS || 7),
    hostGraceMs: Number(env.HOST_GRACE_MS || 60000),
    rateLimitIp: env.RATE_LIMIT_IP !== 'false',
    // IP 只以「加密鹽＋當天日期」雜湊後暫存（防濫用用），無法反推原本的 IP，也無法跨天追蹤
    ipSalt: env.IP_HASH_SALT || serviceAccount?.private_key || 'emulator-only',
  });
  return { backend, emulator };
}

function corsHeaders(req, env) {
  const origin = req.headers.get('origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || (env.EMULATOR === 'true' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin));
  return ok
    ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400', vary: 'origin' }
    : { vary: 'origin' };
}

function json(body, status, cors) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: cors['access-control-allow-origin'] ? 204 : 403, headers: cors });
    if (url.pathname === '/health') return json({ ok: true }, 200, cors);
    if (url.pathname !== '/api' || req.method !== 'POST') return json({ error: { code: 'not-found', message: '找不到' } }, 404, cors);
    if (!cors['access-control-allow-origin'] && req.headers.get('origin')) return json({ error: { code: 'permission-denied', message: '不允許的來源網站' } }, 403, cors);

    try {
      // 防大量呼叫：先依 IP 限速（在驗證登入與存取資料庫之前就擋下，最省資源）
      const ip = req.headers.get('cf-connecting-ip') || '';
      if (env.IP_LIMITER && ip && !(await env.IP_LIMITER.limit({ key: ip })).success) throw new ApiError('resource-exhausted', '操作太頻繁，請稍後再試');
      const len = Number(req.headers.get('content-length') || 0);
      if (len > MAX_BODY) throw new ApiError('invalid-argument', '請求內容過大');
      const text = await req.text();
      if (text.length > MAX_BODY) throw new ApiError('invalid-argument', '請求內容過大');
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new ApiError('invalid-argument', '請求格式錯誤');
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ApiError('invalid-argument', '請求格式錯誤');
      const { backend, emulator } = setup(env);
      const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      let uid;
      try {
        uid = await verifyIdToken(token, { projectId: env.FIREBASE_PROJECT_ID, emulator });
      } catch (e) {
        if (e instanceof AuthError) throw new ApiError('unauthenticated', e.message);
        throw e;
      }
      // 再依玩家身分限速（同一個人換 IP 也擋得住）
      if (env.USER_LIMITER && !(await env.USER_LIMITER.limit({ key: uid })).success) throw new ApiError('resource-exhausted', '操作太頻繁，請稍後再試');
      const result = await backend.handle(data.op, { uid, ip }, data);
      return json({ result }, 200, cors);
    } catch (e) {
      const ae = e instanceof ApiError ? e : new ApiError('internal', '伺服器發生錯誤');
      if (!(e instanceof ApiError)) console.error(e);
      return json({ error: { code: ae.code, message: ae.message, details: ae.details || null } }, HTTP_STATUS[ae.code] || 500, cors);
    }
  },

  async scheduled(_event, env, ctx) {
    const { backend } = setup(env);
    ctx.waitUntil(backend.cleanup());
  },
};
