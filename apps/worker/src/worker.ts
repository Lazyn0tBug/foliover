import crypto from 'node:crypto';
import path from 'pathe';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { ensureDir, pruneOldFiles } from '../../../packages/infrastructure/src/paths.ts';
import { fileSafeTimestamp, localDateKey } from '../../../packages/infrastructure/src/time.ts';
import { getBackupRoot } from '../../../packages/infrastructure/src/storage.ts';
import { readEnv } from '../../../packages/infrastructure/src/env.ts';

const BACKUPS_TO_KEEP = 14;

export async function performBackup(
  repos: RepositoryContext,
): Promise<{ backupFile: string; createdAt: string }> {
  const backupRoot = getBackupRoot();
  const dbBackupDir = ensureDir(path.join(backupRoot, 'db'));

  const ext = repos.maintenance.backupFileExtension;
  const backupFile = path.join(dbBackupDir, `foliover_${fileSafeTimestamp()}${ext}`);
  await repos.maintenance.backupDatabaseSnapshot(backupFile);

  // 只保留最近 14 份备份
  pruneOldFiles(dbBackupDir, ext, BACKUPS_TO_KEEP);

  return { backupFile, createdAt: new Date().toISOString() };
}

export async function maybeEnqueueDailyMaintenance(
  repos: RepositoryContext,
  now: Date = new Date(),
): Promise<{ backupEnqueued: boolean; backupRan: boolean; scheduledDate: string }> {
  const todayKey = localDateKey(now);
  const env = readEnv();
  if (!env.DAILY_MAINTENANCE_ENABLED) {
    return { backupEnqueued: false, backupRan: false, scheduledDate: todayKey };
  }

  const cronHour = env.MAINTENANCE_CRON_HOUR;
  if (now.getHours() < cronHour) {
    return { backupEnqueued: false, backupRan: false, scheduledDate: todayKey };
  }

  const lastBackupDate = await repos.admin.getConfigValue<string>(
    'maintenance.lastAutoBackupDate',
    '',
  );
  if (lastBackupDate === todayKey) {
    return { backupEnqueued: false, backupRan: false, scheduledDate: todayKey };
  }

  const backupRes = await performBackup(repos);
  await repos.runInTx(async (tx) => {
    await tx.admin.upsertConfig('maintenance.lastAutoBackupDate', todayKey, null);
    await tx.audit.recordAuditLog({
      traceId: crypto.randomUUID(),
      actorId: null,
      actorRole: 'SYSTEM',
      action: 'BACKUP_RUN',
      targetType: 'SYS_BACKUP',
      targetId: path.basename(backupRes.backupFile),
      diffSnapshot: {
        source: 'DAILY_CRON',
        scheduledDate: todayKey,
        createdAt: backupRes.createdAt,
      },
    });
  });

  logger.info(
    { scheduledDate: todayKey, backupFile: path.basename(backupRes.backupFile) },
    'Daily maintenance backup completed',
  );
  return { backupEnqueued: true, backupRan: true, scheduledDate: todayKey };
}

export async function runWorkerTick(repos: RepositoryContext): Promise<void> {
  await maybeEnqueueDailyMaintenance(repos);
}

let workerTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let stopRequested = false;
let activeTickPromise: Promise<void> | null = null;

async function executeScheduledTick(repos: RepositoryContext): Promise<void> {
  if (stopRequested || activeTickPromise) return;
  const promise = (async () => {
    try {
      await runWorkerTick(repos);
    } catch (err) {
      logger.error({ err }, 'Worker tick error');
    } finally {
      activeTickPromise = null;
    }
  })();
  activeTickPromise = promise;
  await promise;
}

export function startWorkerLoop(repos: RepositoryContext): void {
  if (workerTimer) return;
  stopRequested = false;
  workerTimer = setInterval(() => {
    void executeScheduledTick(repos);
  }, 60_000);

  startupTimer = setTimeout(() => {
    startupTimer = null;
    void executeScheduledTick(repos);
  }, 500);
}

export async function stopWorkerLoop(): Promise<void> {
  stopRequested = true;
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  if (activeTickPromise) {
    await activeTickPromise;
  }
}
