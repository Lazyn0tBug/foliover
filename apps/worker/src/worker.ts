import crypto from 'node:crypto';
import path from 'pathe';
import {
  AI_TRACE_PURGE_INTERVAL_DAYS,
  AI_TRACE_RETENTION_DAYS,
  aiTraceRetentionCutoff,
  planAiTracePurge,
} from '../../../packages/domain/src/activities/review/ai-trace-retention.ts';
import type { DashboardAnalysisScope } from '../../../packages/domain/src/activities/review/dashboard-analysis.ts';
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
/** AI 执行记录清理失败后，隔多久再试。 */
export const AI_TRACE_PURGE_RETRY_DELAY_MS = 30 * 60 * 1000;
const AI_TRACE_PURGE_CONFIG_KEY = 'maintenance.lastAiTracePurgeAt';
const DAY_MS = 24 * 60 * 60 * 1000;
/** AI 执行记录清理失败后，下一次允许重试的时间（毫秒时间戳）；成功后清零。 */
let aiTracePurgeRetryNotBefore = 0;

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

/**
 * 清除可以清除的 AI 执行记录（规则见 ai-trace-retention.ts：超过 90 天且对到的评审都已关闭）。
 * 返回各种类清除的条数与继续保留的条数；写一条系统审计（有清除时）。
 */
export async function purgeAiTraces(
  repos: RepositoryContext,
  now: Date = new Date(),
): Promise<{
  cutoff: string;
  purged: number;
  purgedByType: { RUBRIC_COPILOT: number; DASHBOARD_ANALYSIS: number };
  keptCount: number;
}> {
  const cutoff = aiTraceRetentionCutoff(now).toISOString();
  const traces = await repos.traces.listRunTraceRefsBefore(cutoff);
  const dashboardTraceIds = traces
    .filter((t) => t.agentType === 'DASHBOARD_ANALYSIS')
    .map((t) => t.id);
  const [reviews, scopes] = await Promise.all([
    traces.length > 0 ? repos.reviews.listReviews({}) : Promise.resolve([]),
    repos.dashboardAnalyses.listAnalysisScopesByTraceIds(dashboardTraceIds),
  ]);
  const plan = planAiTracePurge({
    traces,
    reviews: reviews.map((r) => ({ id: r.id, rubricId: r.rubricId, status: r.status })),
    analysisScopes: new Map<string, DashboardAnalysisScope>(
      scopes.map((s) => [s.traceRecordId, s.scope]),
    ),
  });

  let purged = 0;
  await repos.runInTx(async (tx) => {
    purged = await tx.traces.deleteRunTraces(plan.ids);
    await tx.admin.upsertConfig(AI_TRACE_PURGE_CONFIG_KEY, now.toISOString(), null);
    if (purged > 0) {
      await tx.audit.recordAuditLog({
        traceId: crypto.randomUUID(),
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'AI_TRACE_PURGE',
        targetType: 'AGENT_RUN_TRACE',
        targetId: cutoff.slice(0, 10),
        diffSnapshot: {
          source: 'WORKER',
          retentionDays: AI_TRACE_RETENTION_DAYS,
          createdBefore: cutoff,
          purged,
          purgedByType: plan.purgedByType,
          keptCount: plan.keptCount,
        },
      });
    }
  });
  workerLog.info('ai_trace.purge_completed', {
    createdBefore: cutoff,
    purged,
    purgedByType: plan.purgedByType,
    keptCount: plan.keptCount,
  });
  return { cutoff, purged, purgedByType: plan.purgedByType, keptCount: plan.keptCount };
}

/**
 * 每 15 天清理一次 AI 执行记录：与自动备份同一个开关与同一个钟点（之后才跑），
 * 上次清理时间存在系统参数 maintenance.lastAiTracePurgeAt。失败记 error，30 分钟后再试。
 */
export async function maybePurgeAiTraces(
  repos: RepositoryContext,
  now: Date = new Date(),
): Promise<{ ran: boolean }> {
  const env = readEnv();
  if (!env.DAILY_MAINTENANCE_ENABLED) return { ran: false };
  if (now.getHours() < env.MAINTENANCE_CRON_HOUR) return { ran: false };
  if (now.getTime() < aiTracePurgeRetryNotBefore) return { ran: false };

  const lastRun = await repos.admin.getConfigValue<string>(AI_TRACE_PURGE_CONFIG_KEY, '');
  const lastRunMs = lastRun ? Date.parse(lastRun) : Number.NaN;
  if (
    Number.isFinite(lastRunMs) &&
    now.getTime() - lastRunMs < AI_TRACE_PURGE_INTERVAL_DAYS * DAY_MS
  ) {
    return { ran: false };
  }

  try {
    await purgeAiTraces(repos, now);
  } catch (err) {
    aiTracePurgeRetryNotBefore = now.getTime() + AI_TRACE_PURGE_RETRY_DELAY_MS;
    workerLog.error('ai_trace.purge_failed', {
      nextAttemptAt: new Date(aiTracePurgeRetryNotBefore).toISOString(),
      err,
    });
    return { ran: false };
  }
  aiTracePurgeRetryNotBefore = 0;
  return { ran: true };
}

export async function runWorkerTick(repos: RepositoryContext): Promise<void> {
  await maybeEnqueueDailyMaintenance(repos);
  await maybePurgeAiTraces(repos);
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
