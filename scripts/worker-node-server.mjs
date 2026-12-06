// 在 Node.js 上執行 Cloudflare Worker 程式碼（本機測試用）。
// Worker 只使用標準 Web API（fetch、Request/Response、crypto.subtle），Node 也內建。
// 用途：Windows 的 Smart App Control 會封鎖未簽章的 workerd.exe（wrangler dev 需要它）。
import http from 'node:http';
import worker from '../worker/src/index.js';

export function startWorkerServer({ port = 8787, env }) {
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v != null) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      headers.set('cf-connecting-ip', req.socket.remoteAddress || '');
      const request = new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
      const response = await worker.fetch(request, env, { waitUntil() {} });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      console.error(e);
      res.writeHead(500);
      res.end();
    }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
