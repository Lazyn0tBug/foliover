/**
 * worker 的调度：每分钟检查一次该不该做每日备份与 AI 执行记录清理，并管理失败后的重试间隔。
 * 「做什么、记什么」在用例层 packages/application/src/maintenance.ts；这里只决定何时调用、
 * 失败后隔多久再试、错误日志怎么限流。接口层的手动备份直接调用同一个用例，不引用本文件。
 */
import crypto from 'node:crypto';
import {
  isAiTracePurgeDue,
  isDailyBackupDue,
  purgeAiTraces,
  runDailyBackup,
  type MaintenanceContext,
  type MaintenanceSchedule,
} from '../../../packages/application/src/maintenance.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createBackupStorage } from '../../../packages/infrastructure/src/backup-storage.ts';
import { readEnv } from '../../../packages/infrastructure/src/env.ts';
import { createLogThrottle, log } from '../../../packages/infrastructure/src/logger.ts';

/** 自动备份失败后，隔多久再试（避免每分钟重试一次、每分钟报错一次）。 */
export const BACKUP_RETRY_DELAY_MS = 30 * 60 * 1000;
/** AI 执行记录清理失败后，隔多久再试。 */
export const AI_TRACE_PURGE_RETRY_DELAY_MS = 30 * 60 * 1000;
/** 同一种后台错误在这段时间内只记一条，并附上期间被压下的次数。 */
const TICK_ERROR_LOG_WINDOW_MS = 60 * 60 * 1000;

const workerLog = log.child({ component: 'worker' });
const tickErrorThrottle = createLogThrottle(TICK_ERROR_LOG_WINDOW_MS);
const backupStorage = createBackupStorage();
/** 自动备份失败后，下一次允许重试的时间（毫秒时间戳）；成功后清零。 */
let backupRetryNotBefore = 0;
/** AI 执行记录清理失败后，下一次允许重试的时间（毫秒时间戳）；成功后清零。 */
let aiTracePurgeRetryNotBefore = 0;

/** 每次维护动作一个新的追踪号，审计与日志据此串起来。 */
function maintenanceContext(repos: RepositoryContext): MaintenanceContext {
  return { repos, services: backupStorage, traceId: crypto.randomUUID(), log: workerLog };
}

/** 开关与钟点每次都从环境变量重新读（测试会临时改环境变量）。 */
function readSchedule(): MaintenanceSchedule {
  const env = readEnv();
  return { enabled: env.DAILY_MAINTENANCE_ENABLED, cronHour: env.MAINTENANCE_CRON_HOUR };
}

/**
 * 每日自动备份：到了约定钟点且今天还没做过就做一次。
 * 失败记 error backup.failed，30 分钟内不再重试。
 */
export async function maybeEnqueueDailyMaintenance(
  repos: RepositoryContext,
  now: Date = new Date(),
): Promise<{ backupEnqueued: boolean; backupRan: boolean; scheduledDate: string }> {
  const { due, scheduledDate } = await isDailyBackupDue(
    { repos },
    { now, schedule: readSchedule() },
  );
  if (!due || now.getTime() < backupRetryNotBefore) {
    return { backupEnqueued: false, backupRan: false, scheduledDate };
  }

  try {
    await runDailyBackup(maintenanceContext(repos), { scheduledDate });
  } catch (err) {
    backupRetryNotBefore = now.getTime() + BACKUP_RETRY_DELAY_MS;
    workerLog.error('backup.failed', {
      scheduledDate,
      nextAttemptAt: new Date(backupRetryNotBefore).toISOString(),
      err,
    });
    return { backupEnqueued: true, backupRan: false, scheduledDate };
  }
  backupRetryNotBefore = 0;
  return { backupEnqueued: true, backupRan: true, scheduledDate };
}

/**
 * 每 15 天清理一次 AI 执行记录：与自动备份同一个开关与同一个钟点（规则见用例 isAiTracePurgeDue）。
 * 失败记 error ai_trace.purge_failed，30 分钟后再试。
 */
export async function maybePurgeAiTraces(
  repos: RepositoryContext,
  now: Date = new Date(),
): Promise<{ ran: boolean }> {
  if (now.getTime() < aiTracePurgeRetryNotBefore) return { ran: false };
  if (!(await isAiTracePurgeDue({ repos }, { now, schedule: readSchedule() }))) {
    return { ran: false };
  }

  try {
    await purgeAiTraces(maintenanceContext(repos), now);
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
