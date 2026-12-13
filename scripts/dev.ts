// 開發啟動：照 Markflow 的做法，前端交給 Vite 自己的開發伺服器（跑在 Node 上），
// API 由 Bun 原生伺服器提供，兩個行程各自重新載入，互不拖累。
// 瀏覽器只開 http://localhost:3000，/api 由 Vite 轉給 API（預設 3001 埠）。
import { spawn, type ChildProcess } from 'node:child_process';

const bunBin = process.execPath;
const webPort = process.env.WEB_PORT ?? '3000';
const apiPort = process.env.API_PORT ?? '3001';

const children: ChildProcess[] = [];
let stopping = false;

function stop(code = 0): void {
  if (stopping) return;
  stopping = true;
  const alive = children.filter((c) => c.exitCode === null && c.signalCode === null);
  if (alive.length === 0) process.exit(code);
  let remaining = alive.length;
  for (const child of alive) {
    child.once('exit', () => {
      remaining -= 1;
      if (remaining === 0) process.exit(code);
    });
    child.kill();
  }
}

function run(name: string, args: string[], env: Record<string, string>): void {
  const child = spawn(bunBin, args, { env: { ...process.env, ...env }, stdio: 'inherit' });
  children.push(child);
  child.on('exit', (code) => {
    if (stopping) return;
    console.error(`[dev] ${name} 已結束（代碼 ${code ?? '-'}），一併停止其他行程`);
    stop(code ?? 1);
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

run('api', ['--watch', 'apps/api/src/index.ts'], {
  PORT: apiPort,
  EMBEDDED_WORKER: process.env.EMBEDDED_WORKER ?? 'true',
  SERVE_STATIC: 'false',
});
run('web', ['run', 'dev:web'], { API_PORT: apiPort, WEB_PORT: webPort });

console.log(`[dev] 前端 http://localhost:${webPort}  ·  API http://localhost:${apiPort}/api/v1`);
