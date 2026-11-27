import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { createAuthAndAdminRouter } from './apps/api/src/routes-auth-admin.ts';
import { createProcessAndReviewRouter } from './apps/api/src/routes-process-review.ts';
import { createSkillsRouter } from './apps/api/src/routes-skills.ts';
import { originCsrfGuard, traceMiddleware } from './apps/api/src/middleware.ts';
import { startWorkerLoop, stopWorkerLoop } from './apps/worker/src/worker.ts';
import { openDatabase, runMigrations } from './packages/db/src/schema.ts';
import { seedDatabase } from './packages/db/src/seed.ts';
import { logger } from './packages/infrastructure/src/logger.ts';

async function bootstrap() {
  const db = openDatabase();
  runMigrations(db);
  await seedDatabase(db);

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '10mb' }));
  app.use(cookieParser());
  app.use(traceMiddleware);
  app.use(originCsrfGuard);

  // Mount /api/v1 routes
  const apiRouter = express.Router();
  apiRouter.use(createAuthAndAdminRouter(db));
  apiRouter.use(createSkillsRouter(db));
  apiRouter.use(createProcessAndReviewRouter(db));
  app.use('/api/v1', apiRouter);

  const httpServer = http.createServer(app);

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

  startWorkerLoop(db);

  const port = Number(process.env.PORT ?? 3000);
  httpServer.listen(port, '0.0.0.0', () => {
    logger.info({ port }, 'foliover server listening');
    console.log(`foliover server listening on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    stopWorkerLoop();
    httpServer.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start foliover server:', err);
  process.exit(1);
});
