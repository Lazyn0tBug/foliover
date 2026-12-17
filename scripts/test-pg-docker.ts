/**
 * 本机在 Docker 的 PostgreSQL 17 上跑 API 与端到端测试（bun run test:pg:docker）。
 *
 * 数据库与测试都在容器里：测试容器自带 pg_dump 17，本机不用装 PostgreSQL 客户端，备份相关测试也能跑；
 * 环境与持续集成的 PostgreSQL 17 任务一样是 Linux。跑完（含 Ctrl+C 中断）都会收掉容器，数据库数据不留。
 *
 * 用法：
 *   bun run test:pg:docker                       跑 bun run test:pg 的全部内容
 *   bun run test:pg:docker -- apps/api/tests/x   只跑指定的测试文件或目录（仍在 PostgreSQL 上）
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import path from 'pathe';

const composeFile = path.resolve(process.cwd(), 'docker', 'compose.test.yml');
const composeArgs = ['compose', '-f', composeFile];

const env: NodeJS.ProcessEnv = {
  ...process.env,
  // 测试用的主密钥，每次随机；已设置的沿用
  APP_MASTER_KEY: process.env.APP_MASTER_KEY || randomBytes(32).toString('hex'),
};

function docker(args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn('docker', args, { env, stdio: 'inherit' });
    child.on('error', (err) => {
      console.error(`[test:pg:docker] 无法运行 docker：${err.message}`);
      console.error(
        '[test:pg:docker] 请先安装并启动 Docker Desktop（或 Docker Engine 与 compose 插件）。',
      );
      resolve(127);
    });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

let cleaning: Promise<number> | null = null;
function cleanup(): Promise<number> {
  cleaning ??= docker([...composeArgs, 'down', '--volumes', '--remove-orphans']);
  return cleaning;
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void cleanup().then(() => process.exit(130));
  });
}

const extra = process.argv.slice(2);
const testCommand = extra.length > 0 ? ['bun', 'test', ...extra] : [];

const code = await docker([...composeArgs, 'run', '--rm', '--build', 'test', ...testCommand]);
// 127：没找到 docker，也就没有容器要收
if (code !== 127) await cleanup();
process.exit(code);
