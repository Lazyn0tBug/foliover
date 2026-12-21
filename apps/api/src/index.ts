import 'dotenv/config';
import path from 'pathe';
import { Hono } from 'hono';
import {
  flushLogs,
  installProcessErrorHandlers,
  log,
  setLogRole,
} from '../../../packages/infrastructure/src/logger.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { startWorkerLoop, stopWorkerLoop } from '../../worker/src/worker.ts';
import { createApiApp } from './app.ts';
import { requestBodyMaxBytes } from './body-limits.ts';
import { securityHeaders } from './http/security.ts';
import { serveDist } from './static-files.ts';
import { assertEnv } from '../../../packages/infrastructure/src/env.ts';

function createRootHonoApp(apiApp: ReturnType<typeof createApiApp>, serveStatic: boolean): Hono {
  const root = new Hono();
  root.use('*', securityHeaders);
  root.route('/', apiApp);
  // 没有匹配的接口路径回 404 JSON，不落到前端首页（否则调用方会拿到 200 的 HTML）。
  root.all('/api/*', (c) =>
    c.json(
      { code: 'NOT_FOUND', message: '接口不存在', data: null, traceId: crypto.randomUUID() },
      404,
    ),
  );

  if (serveStatic) {
    root.get('*', serveDist(path.resolve(process.cwd(), 'dist')));
  }

  return root;
}

type BunRuntime = {
  serve: (opts: {
    port: number;
    hostname: string;
    fetch: (req: Request) => Response | Promise<Response>;
    maxRequestBodySize?: number;
    idleTimeout?: number;
  }) => { stop: (closeActiveConnections?: boolean) => Promise<void> | void };
};

async function main(): Promise<void> {
  setLogRole('api');
  installProcessErrorHandlers();
  const env = assertEnv();
  const repos = await createRepositoryContext();
  const apiApp = createApiApp(repos);
  const serveStatic = env.SERVE_STATIC || env.NODE_ENV === 'production';
  const rootApp = createRootHonoApp(apiApp, serveStatic);

  const embeddedWorker = env.EMBEDDED_WORKER;
  if (embeddedWorker) {
    startWorkerLoop(repos);
  }

  const port = env.PORT;
  // 只跑在 Bun 上：直接用 Bun 原生伺服器，不再經過 Node 相容層。
  const bun = (globalThis as { Bun?: BunRuntime }).Bun;
  if (!bun) {
    throw new Error('foliover API 需要用 Bun 啟動（bun apps/api/src/index.ts）');
  }
  const server = bun.serve({
    port,
    hostname: env.SERVER_HOST,
    fetch: rootApp.fetch,
    // 进程级硬上限：超过的请求体 Bun 直接拒绝，不会读进内存
    maxRequestBodySize: requestBodyMaxBytes(),
    // Bun 默认 10 秒就断开未完成的请求，上传大文件、调用模型都会被切断
    idleTimeout: env.HTTP_IDLE_TIMEOUT_SECONDS,
  });
  log.info('process.started', {
    port,
    idleTimeoutSeconds: env.HTTP_IDLE_TIMEOUT_SECONDS,
    runtime: 'bun',
    driver: repos.maintenance.driver,
    embeddedWorker,
    serveStatic,
  });
  console.log(
    `foliover Hono API listening on http://0.0.0.0:${port} (driver=${repos.maintenance.driver}, worker=${embeddedWorker}, static=${serveStatic})`,
  );
  const closeServer = async (): Promise<void> => {
    await server.stop(false);
  };

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('process.stopping', { signal });
    void (embeddedWorker ? stopWorkerLoop() : Promise.resolve())
      .then(() => closeServer())
      .then(() => repos.maintenance.close())
      .then(
        () => {
          log.info('process.stopped', { signal });
          return 0;
        },
        (err: unknown) => {
          log.error('process.stop_failed', { signal, err });
          return 1;
        },
      )
      .then((code) => flushLogs().then(() => process.exit(code)));
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  log.fatal('process.start_failed', { err });
  console.error('Failed to start foliover API server:', err);
  void flushLogs().finally(() => process.exit(1));
});
