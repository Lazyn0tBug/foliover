import 'dotenv/config';
import {
  flushLogs,
  installProcessErrorHandlers,
  log,
  setLogRole,
} from '../../../packages/infrastructure/src/logger.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { startWorkerLoop, stopWorkerLoop } from './worker.ts';

async function main(): Promise<void> {
  setLogRole('worker');
  installProcessErrorHandlers();
  const repos = await createRepositoryContext();
  startWorkerLoop(repos);

  const runtime = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined' ? 'bun' : 'node';
  log.info('process.started', { driver: repos.maintenance.driver, runtime });
  console.log(
    `foliover worker listening (driver=${repos.maintenance.driver}, runtime=${runtime}, pid=${process.pid})`,
  );

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('process.stopping', { signal });
    const timeout = setTimeout(() => {
      log.error('process.stop_timeout', { signal, timeoutMs: 15_000 });
      void flushLogs().finally(() => process.exit(1));
    }, 15_000);
    timeout.unref();

    void stopWorkerLoop()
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
      .then((code) => {
        clearTimeout(timeout);
        return flushLogs().then(() => process.exit(code));
      });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  log.fatal('process.start_failed', { err });
  console.error('Failed to start foliover worker:', err);
  void flushLogs().finally(() => process.exit(1));
});
