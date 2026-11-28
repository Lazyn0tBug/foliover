import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import express from 'express';
import { createApiApp } from './apps/api/src/app.ts';
import { startWorkerLoop, stopWorkerLoop } from './apps/worker/src/worker.ts';
import { logger } from './packages/infrastructure/src/logger.ts';
import { createRepositoryContext } from './packages/infrastructure/src/repositories/factory.ts';

async function bootstrap() {
  const repos = await createRepositoryContext();
  const apiApp = createApiApp(repos);
  const honoListener = getRequestListener(apiApp.fetch);

  const app = express();
  app.set('trust proxy', true);

  const httpServer = http.createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    if (rawUrl === '/api/v1' || rawUrl.startsWith('/api/v1/') || rawUrl.startsWith('/api/v1?')) {
      void honoListener(req, res);
      return;
    }
    app(req, res);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: { server: httpServer },
        ws: { server: httpServer },
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const embeddedWorker = process.env.EMBEDDED_WORKER !== 'false';
  if (embeddedWorker) {
    startWorkerLoop(repos);
  }

  const port = process.env.NODE_ENV !== 'production' ? 3000 : Number(process.env.PORT ?? 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    logger.info({ port, driver: repos.maintenance.driver, embeddedWorker }, 'foliover server listening');
    console.log(`foliover server listening on http://0.0.0.0:${port}`);
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void (embeddedWorker ? stopWorkerLoop() : Promise.resolve()).finally(() => {
      httpServer.close(() => {
        void repos.maintenance.close().finally(() => {
          process.exit(0);
        });
      });
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start foliover server:', err);
  process.exit(1);
});
