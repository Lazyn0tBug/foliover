import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { V5RepositoryContext } from '../../../packages/domain/src/ports/v5-repositories.ts';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { getBackupRoot } from '../../../packages/infrastructure/src/storage.ts';
import { readEnv } from '../../../packages/infrastructure/src/env.ts';

export async function performBackup(
  repos: V5RepositoryContext,
): Promise<{ backupFile: string; createdAt: string }> {
  const backupRoot = getBackupRoot();
  const dbBackupDir = path.join(backupRoot, 'db');
  fs.mkdirSync(dbBackupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const ext = repos.maintenance.backupFileExtension;
  const backupFile = path.join(dbBackupDir, `foliover_${stamp}${ext}`);
  await repos.maintenance.backupDatabaseSnapshot(backupFile);

  // Keep latest 14 backups
  const files = fs
    .readdirSync(dbBackupDir)
    .filter((f) => f.endsWith(ext))
    .sort()
    .reverse();
  for (const old of files.slice(14)) {
    fs.rmSync(path.join(dbBackupDir, old), { force: true });
  }

  return { backupFile, createdAt: new Date().toISOString() };
}

export async function maybeEnqueueDailyMaintenance(
  repos: V5RepositoryContext,
  now: Date = new Date(),
): Promise<{ backupEnqueued: boolean; backupRan: boolean; scheduledDate: string }> {
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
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

export async function runWorkerTick(repos: V5RepositoryContext): Promise<void> {
  await maybeEnqueueDailyMaintenance(repos);
}

let workerTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let stopRequested = false;
let activeTickPromise: Promise<void> | null = null;

async function executeScheduledTick(repos: V5RepositoryContext): Promise<void> {
  if (stopRequested || activeTickPromise) return;
  const promise = (async () => {
    try {
      await runWorkerTick(repos);
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Worker tick error');
    } finally {
      activeTickPromise = null;
    }
  })();
  activeTickPromise = promise;
  await promise;
}

export function startWorkerLoop(repos: V5RepositoryContext): void {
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
