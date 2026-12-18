/**
 * 系统维护用例：数据库备份（手动、每日自动）与 AI 执行记录清理。
 *
 * 这里只放「做什么、记什么」：备份文件的存放经 BackupStorage 端口，数据库快照经仓储，
 * 审计与系统参数在同一事务里写。「什么时候做、失败后隔多久再试」属于调度，
 * 留在 apps/worker（定时循环、重试间隔、错误日志限流），worker 只调用这里的用例。
 * 这样接口层（手动备份）与 worker（自动备份）共用同一份备份流程，接口层不再引用 worker。
 */
import path from 'pathe';
import {
  AI_TRACE_PURGE_INTERVAL_DAYS,
  AI_TRACE_RETENTION_DAYS,
  aiTraceRetentionCutoff,
  planAiTracePurge,
} from '../../domain/src/activities/review/ai-trace-retention.ts';
import type { DashboardAnalysisScope } from '../../domain/src/activities/review/dashboard-analysis.ts';
import { localDateKey } from '../../domain/src/common/local-date.ts';
import type { BackupStorage } from '../../domain/src/ports/services.ts';
import type { AnonymousUseCaseContext } from './context.ts';

/** 备份目录只保留最近 14 份。 */
export const BACKUPS_TO_KEEP = 14;
/** 系统参数：上次每日自动备份的本地日期（YYYY-MM-DD）。 */
export const LAST_AUTO_BACKUP_CONFIG_KEY = 'maintenance.lastAutoBackupDate';
/** 系统参数：上次清理 AI 执行记录的时间（ISO）。 */
export const AI_TRACE_PURGE_CONFIG_KEY = 'maintenance.lastAiTracePurgeAt';
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 维护用例的上下文：没有登录用户（审计记 actorRole SYSTEM），也不需要整套平台服务，
 * 只要备份存放端口。接口层的 UseCaseContext 结构上满足它，可以直接传入。
 */
export type MaintenanceContext = Pick<AnonymousUseCaseContext, 'repos' | 'traceId' | 'log'> & {
  services: BackupStorage;
};

/** 自动维护的开关与钟点（由 worker 从环境变量读出后传入，用例层不读环境变量）。 */
export interface MaintenanceSchedule {
  enabled: boolean;
  /** 本地时间几点之后才做（0–23）。 */
  cronHour: number;
}

/** 做一次数据库快照，并只保留最近 14 份。返回备份文件名（不含目录）与完成时间。 */
export async function performBackup(
  ctx: MaintenanceContext,
): Promise<{ backupFile: string; createdAt: string }> {
  const { repos, services, log } = ctx;
  const ext = repos.maintenance.backupFileExtension;
  const backupPath = services.newBackupFilePath(ext);
  const startedAt = Date.now();
  await repos.maintenance.backupDatabaseSnapshot(backupPath);

  const pruned = services.pruneBackups(ext, BACKUPS_TO_KEEP);
  const backupFile = path.basename(backupPath);
  log.info('backup.completed', {
    backupFile,
    durationMs: Date.now() - startedAt,
    prunedCount: pruned.length,
  });
  return { backupFile, createdAt: new Date().toISOString() };
}

/**
 * 今天是否该做每日自动备份：开关打开、已过约定钟点、今天还没做过。
 * scheduledDate 是 now 的本地日期，做完后记进系统参数。
 */
export async function isDailyBackupDue(
  ctx: Pick<MaintenanceContext, 'repos'>,
  input: { now: Date; schedule: MaintenanceSchedule },
): Promise<{ due: boolean; scheduledDate: string }> {
  const { now, schedule } = input;
  const scheduledDate = localDateKey(now);
  if (!schedule.enabled || now.getHours() < schedule.cronHour) {
    return { due: false, scheduledDate };
  }
  const lastBackupDate = await ctx.repos.systemConfig.getConfigValue<string>(
    LAST_AUTO_BACKUP_CONFIG_KEY,
    '',
  );
  return { due: lastBackupDate !== scheduledDate, scheduledDate };
}

/**
 * 每日自动备份：备份成功后，在同一事务里记下今天已备份并写系统审计（来源 DAILY_CRON）。
 * 备份失败时抛出原错误，由 worker 决定何时重试。
 */
export async function runDailyBackup(
  ctx: MaintenanceContext,
  input: { scheduledDate: string },
): Promise<{ backupFile: string; createdAt: string }> {
  const { repos, traceId, log } = ctx;
  const result = await performBackup(ctx);
  await repos.runInTx(async (tx) => {
    await tx.systemConfig.upsertConfig(LAST_AUTO_BACKUP_CONFIG_KEY, input.scheduledDate, null);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: null,
      actorRole: 'SYSTEM',
      action: 'BACKUP_RUN',
      targetType: 'SYS_BACKUP',
      targetId: result.backupFile,
      diffSnapshot: {
        source: 'DAILY_CRON',
        scheduledDate: input.scheduledDate,
        createdAt: result.createdAt,
      },
    });
  });
  log.info('maintenance.daily_completed', {
    scheduledDate: input.scheduledDate,
    backupFile: result.backupFile,
  });
  return result;
}

/**
 * 是否该清理 AI 执行记录：与每日备份同一个开关与钟点，且距上次清理已满 15 天
 * （上次清理时间记在系统参数 maintenance.lastAiTracePurgeAt；没有记录或无法解析时视为该清理）。
 */
export async function isAiTracePurgeDue(
  ctx: Pick<MaintenanceContext, 'repos'>,
  input: { now: Date; schedule: MaintenanceSchedule },
): Promise<boolean> {
  const { now, schedule } = input;
  if (!schedule.enabled || now.getHours() < schedule.cronHour) return false;
  const lastRun = await ctx.repos.systemConfig.getConfigValue<string>(
    AI_TRACE_PURGE_CONFIG_KEY,
    '',
  );
  const lastRunMs = lastRun ? Date.parse(lastRun) : Number.NaN;
  return !(
    Number.isFinite(lastRunMs) && now.getTime() - lastRunMs < AI_TRACE_PURGE_INTERVAL_DAYS * DAY_MS
  );
}

/**
 * 清除可以清除的 AI 执行记录（规则见 ai-trace-retention.ts：超过 90 天且对到的评审都已关闭）。
 * 在同一事务里删除记录、记下本次清理时间，有清除时写一条系统审计。
 * 返回各种类清除的条数与继续保留的条数。
 */
export async function purgeAiTraces(
  ctx: Pick<MaintenanceContext, 'repos' | 'traceId' | 'log'>,
  now: Date = new Date(),
): Promise<{
  cutoff: string;
  purged: number;
  purgedByType: { RUBRIC_COPILOT: number; DASHBOARD_ANALYSIS: number };
  keptCount: number;
}> {
  const { repos, traceId, log } = ctx;
  const cutoff = aiTraceRetentionCutoff(now).toISOString();
  const traces = await repos.traces.listRunTraceRefsBefore(cutoff);
  const dashboardTraceIds = traces
    .filter((t) => t.agentType === 'DASHBOARD_ANALYSIS')
    .map((t) => t.id);
  const [reviews, scopes] = await Promise.all([
    traces.length > 0 ? repos.reviews.listReviews({}) : Promise.resolve([]),
    repos.dashboardAnalyses.listAnalysisScopesByTraceIds(dashboardTraceIds),
  ]);
  const baselines = await repos.rubrics.listReviewBaselineSummaries(reviews.map((r) => r.id));
  const baselineByReview = new Map(baselines.map((b) => [b.reviewId, b]));
  const plan = planAiTracePurge({
    traces,
    reviews: reviews.map((r) => {
      const b = baselineByReview.get(r.id);
      return {
        id: r.id,
        baselineId: b?.id ?? null,
        rubricId: b?.rubricId ?? null,
        status: r.status,
      };
    }),
    analysisScopes: new Map<string, DashboardAnalysisScope>(
      scopes.map((s) => [s.traceRecordId, s.scope]),
    ),
  });

  let purged = 0;
  await repos.runInTx(async (tx) => {
    purged = await tx.traces.deleteRunTraces(plan.ids);
    await tx.systemConfig.upsertConfig(AI_TRACE_PURGE_CONFIG_KEY, now.toISOString(), null);
    if (purged > 0) {
      await tx.audit.recordAuditLog({
        traceId,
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
  log.info('ai_trace.purge_completed', {
    createdBefore: cutoff,
    purged,
    purgedByType: plan.purgedByType,
    keptCount: plan.keptCount,
  });
  return { cutoff, purged, purgedByType: plan.purgedByType, keptCount: plan.keptCount };
}
