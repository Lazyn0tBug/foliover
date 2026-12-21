// 开发启动：照 Markflow 的做法，前端交给 Vite 自己的开发服务器（跑在 Node 上），
// API 由 Bun 原生服务器提供，两个进程各自重新加载，互不拖累。
// 浏览器只开前端端口，/api 由 Vite 转到 API；两个端口的默认值都在 scripts/ports.ts。
import { spawn, type ChildProcess } from 'node:child_process';
import { DEFAULT_API_HOST, DEFAULT_API_PORT, DEFAULT_WEB_HOST, DEFAULT_WEB_PORT } from './ports.ts';

const bunBin = process.execPath;
const webPort = process.env.WEB_PORT ?? String(DEFAULT_WEB_PORT);
const apiPort = process.env.API_PORT ?? String(DEFAULT_API_PORT);
const webHost = process.env.WEB_HOST ?? DEFAULT_WEB_HOST;
const apiHost = process.env.API_HOST ?? DEFAULT_API_HOST;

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
run('web', ['run', 'vite'], {
  API_PORT: apiPort,
  API_HOST: apiHost,
  WEB_PORT: webPort,
  WEB_HOST: webHost,
});

console.log(`[dev] 前端 http://localhost:${webPort}  ·  API http://localhost:${apiPort}/api/v1`);
