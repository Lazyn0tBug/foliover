import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { startWorkerLoop, stopWorkerLoop } from '../../worker/src/worker.ts';
import { createApiApp } from './app.ts';
import { securityHeaders } from './middleware.ts';
import { assertEnv } from '../../../packages/infrastructure/src/env.ts';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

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
    const distDir = path.resolve(process.cwd(), 'dist');
    root.get('*', (c) => {
      const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
      const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
      let targetPath = path.resolve(distDir, safeRel.replace(/^\/+/, ''));
      if (
        !targetPath.startsWith(distDir + path.sep) &&
        targetPath !== path.join(distDir, 'index.html')
      ) {
        return c.text('Forbidden', 403);
      }
      if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
        targetPath = path.join(distDir, 'index.html');
      }
      if (!fs.existsSync(targetPath)) {
        return c.text('Frontend build (dist/index.html) not found. Run bun run build first.', 404);
      }
      const ext = path.extname(targetPath).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      const bytes = fs.readFileSync(targetPath);
      return new Response(bytes, {
        status: 200,
        headers: { 'Content-Type': contentType },
      });
    });
  }

  return root;
}

type BunRuntime = {
  serve: (opts: {
    port: number;
    hostname: string;
    fetch: (req: Request) => Response | Promise<Response>;
  }) => { stop: (closeActiveConnections?: boolean) => Promise<void> | void };
};

async function main(): Promise<void> {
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
    hostname: '0.0.0.0',
    fetch: rootApp.fetch,
  });
  logger.info(
    { port, runtime: 'bun', driver: repos.maintenance.driver, embeddedWorker, serveStatic },
    'foliover Hono API listening on Bun',
  );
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
    logger.info({ signal }, 'Shutting down foliover API server...');
    void (embeddedWorker ? stopWorkerLoop() : Promise.resolve())
      .then(() => closeServer())
      .then(() => repos.maintenance.close())
      .finally(() => {
        process.exit(0);
      });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Failed to start foliover API server:', err);
  process.exit(1);
});
