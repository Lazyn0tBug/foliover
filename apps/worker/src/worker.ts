import crypto from 'node:crypto';
import path from 'pathe';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createLogThrottle, log } from '../../../packages/infrastructure/src/logger.ts';
import { ensureDir, pruneOldFiles } from '../../../packages/infrastructure/src/paths.ts';
import { fileSafeTimestamp, localDateKey } from '../../../packages/infrastructure/src/time.ts';
import { getBackupRoot } from '../../../packages/infrastructure/src/storage.ts';
import { readEnv } from '../../../packages/infrastructure/src/env.ts';

const BACKUPS_TO_KEEP = 14;
/** 自动备份失败后，隔多久再试（避免每分钟重试一次、每分钟报错一次）。 */
export const BACKUP_RETRY_DELAY_MS = 30 * 60 * 1000;
/** 同一种后台错误在这段时间内只记一条，并附上期间被压下的次数。 */
const TICK_ERROR_LOG_WINDOW_MS = 60 * 60 * 1000;

const workerLog = log.child({ component: 'worker' });
const tickErrorThrottle = createLogThrottle(TICK_ERROR_LOG_WINDOW_MS);
/** 自动备份失败后，下一次允许重试的时间（毫秒时间戳）；成功后清零。 */
let backupRetryNotBefore = 0;

export async function performBackup(
  repos: RepositoryContext,
): Promise<{ backupFile: string; createdAt: string }> {
  const backupRoot = getBackupRoot();
  const dbBackupDir = ensureDir(path.join(backupRoot, 'db'));

  const ext = repos.maintenance.backupFileExtension;
  const backupFile = path.join(dbBackupDir, `foliover_${fileSafeTimestamp()}${ext}`);
  const startedAt = Date.now();
  await repos.maintenance.backupDatabaseSnapshot(backupFile);

  // 只保留最近 14 份备份
  const pruned = pruneOldFiles(dbBackupDir, ext, BACKUPS_TO_KEEP);
  workerLog.info('backup.completed', {
    backupFile: path.basename(backupFile),
    durationMs: Date.now() - startedAt,
    prunedCount: pruned.length,
  });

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

  if (now.getTime() < backupRetryNotBefore) {
    return { backupEnqueued: false, backupRan: false, scheduledDate: todayKey };
  }

  let backupRes: { backupFile: string; createdAt: string };
  try {
    backupRes = await performBackup(repos);
  } catch (err) {
    backupRetryNotBefore = now.getTime() + BACKUP_RETRY_DELAY_MS;
    workerLog.error('backup.failed', {
      scheduledDate: todayKey,
      nextAttemptAt: new Date(backupRetryNotBefore).toISOString(),
      err,
    });
    return { backupEnqueued: true, backupRan: false, scheduledDate: todayKey };
  }
  backupRetryNotBefore = 0;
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

  workerLog.info('maintenance.daily_completed', {
    scheduledDate: todayKey,
    backupFile: path.basename(backupRes.backupFile),
  });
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
      // 同一种错误一小时只记一条（带上期间被压下的次数），避免每分钟刷一条
      const key = err instanceof Error ? `${err.name}:${err.message}` : String(err);
      const { emit, suppressed } = tickErrorThrottle(key);
      if (emit) workerLog.error('worker.tick_failed', { err, suppressedSinceLast: suppressed });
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
