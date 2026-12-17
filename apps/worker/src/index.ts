import 'dotenv/config';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { startWorkerLoop, stopWorkerLoop } from './worker.ts';

async function main(): Promise<void> {
  const repos = await createRepositoryContext();
  startWorkerLoop(repos);

  const runtime = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined' ? 'bun' : 'node';
  logger.info(
    { driver: repos.maintenance.driver, runtime, pid: process.pid },
    'foliover standalone worker started',
  );
  console.log(
    `foliover worker listening (driver=${repos.maintenance.driver}, runtime=${runtime}, pid=${process.pid})`,
  );

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Stopping standalone worker...');
    const timeout = setTimeout(() => {
      logger.error('Worker graceful shutdown timed out after 15s');
      process.exit(1);
    }, 15_000);
    timeout.unref();

    void stopWorkerLoop()
      .then(() => repos.maintenance.close())
      .finally(() => {
        clearTimeout(timeout);
        process.exit(0);
      });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start foliover worker');
  console.error('Failed to start foliover worker:', err);
  process.exit(1);
});
