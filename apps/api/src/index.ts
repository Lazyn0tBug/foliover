import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { startWorkerLoop, stopWorkerLoop } from '../../worker/src/worker.ts';
import { createApiApp } from './app.ts';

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
  root.route('/', apiApp);

  if (serveStatic) {
    const distDir = path.resolve(process.cwd(), 'dist');
    root.get('*', (c) => {
      const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
      const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
      let targetPath = path.resolve(distDir, safeRel.replace(/^\/+/, ''));
      if (!targetPath.startsWith(distDir + path.sep) && targetPath !== path.join(distDir, 'index.html')) {
        return c.text('Forbidden', 403);
      }
      if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
        targetPath = path.join(distDir, 'index.html');
      }
      if (!fs.existsSync(targetPath)) {
        return c.text('Frontend build (dist/index.html) not found. Run npm run build first.', 404);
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

async function main(): Promise<void> {
  const repos = await createRepositoryContext();
  const apiApp = createApiApp(repos);
  const serveStatic = process.env.SERVE_STATIC === 'true' || process.env.NODE_ENV === 'production';
  const rootApp = createRootHonoApp(apiApp, serveStatic);

  const embeddedWorker = process.env.EMBEDDED_WORKER === 'true';
  if (embeddedWorker) {
    startWorkerLoop(repos);
  }

  const port = Number(process.env.PORT ?? 3000);
  const bunRuntime = (globalThis as { Bun?: { serve: (opts: { port: number; hostname: string; fetch: (req: Request) => Response | Promise<Response> }) => { stop: (closeActive?: boolean) => void } } }).Bun;

  let closeServer: () => Promise<void>;
  if (bunRuntime?.serve) {
    const server = bunRuntime.serve({
      port,
      hostname: '0.0.0.0',
      fetch: rootApp.fetch,
    });
    logger.info({ port, runtime: 'bun', driver: repos.maintenance.driver, embeddedWorker }, 'foliover Hono API listening on Bun');
    console.log(`foliover Hono API listening on http://0.0.0.0:${port} (runtime=bun, driver=${repos.maintenance.driver})`);
    closeServer = async () => {
      server.stop(false);
    };
  } else {
    const server = serve({
      fetch: rootApp.fetch,
      port,
      hostname: '0.0.0.0',
    });
    logger.info({ port, runtime: 'node', driver: repos.maintenance.driver, embeddedWorker }, 'foliover Hono API listening on Node');
    console.log(`foliover Hono API listening on http://0.0.0.0:${port} (runtime=node, driver=${repos.maintenance.driver})`);
    closeServer = () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
  }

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
