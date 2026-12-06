// 在本機啟動 Cloudflare Worker（wrangler dev，連到 Firebase Emulator），等它就緒後執行指定指令。
// 用法：node scripts/with-worker.mjs <指令...>     node scripts/with-worker.mjs --wait（只啟動並保持執行）
import { spawn } from 'node:child_process';

const PORT = 8787;
const args = process.argv.slice(2);
const vars = {
  EMULATOR: 'true',
  FIREBASE_PROJECT_ID: 'demo-trio',
  DATABASE_URL: 'http://127.0.0.1:9000/?ns=demo-trio-default-rtdb',
  ALLOWED_ORIGINS: 'http://127.0.0.1:5050,http://localhost:5050',
  HOST_GRACE_MS: '1500',
  RATE_LIMIT_IP: 'false', // 所有測試玩家共用 127.0.0.1
};
// 預設在 Node 上執行 Worker 程式碼；設定 USE_WRANGLER=1 則改用 wrangler dev（需要能執行 workerd.exe）
let worker = null;
let log = '';
let server = null;
if (process.env.USE_WRANGLER === '1') {
  const wargs = ['wrangler', 'dev', '--config', 'worker/wrangler.toml', '--port', String(PORT), '--ip', '127.0.0.1', '--local', '--show-interactive-dev-session=false'];
  for (const [k, v] of Object.entries(vars)) wargs.push('--var', `${k}:${v}`);
  worker = spawn('npx', wargs, { shell: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  worker.stdout.on('data', (d) => (log += d));
  worker.stderr.on('data', (d) => (log += d));
} else {
  const { startWorkerServer } = await import('./worker-node-server.mjs');
  server = await startWorkerServer({ port: PORT, env: vars });
}

const stop = () => {
  if (server) server.close();
  if (!worker) return;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(worker.pid), '/T', '/F'], { stdio: 'ignore' });
  else worker.kill('SIGTERM');
};

const deadline = Date.now() + 90_000;
for (;;) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/health`);
    if (r.ok) break;
  } catch {}
  if (Date.now() > deadline || (worker && worker.exitCode != null)) {
    console.error('Worker 啟動失敗：\n' + log);
    stop();
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 500));
}
console.log(`Worker 已在 http://127.0.0.1:${PORT} 就緒`);
if (args[0] === '--wait') {
  console.log('按 Ctrl+C 結束');
  process.on('SIGINT', () => (stop(), process.exit(0)));
  await new Promise(() => {});
}
const child = spawn(args.join(' '), { shell: true, stdio: 'inherit' });
child.on('exit', (code) => {
  stop();
  if (process.env.WORKER_LOG) console.log(log);
  setTimeout(() => process.exit(code ?? 1), 500);
});
