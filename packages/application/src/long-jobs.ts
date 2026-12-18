/**
 * 长任务：耗时较长、依赖外部模型的操作（评分模型助手、Excel 解析）改为「发起即返回任务号，结果写库，页面轮询」。
 * 这样即使请求断线、页面刷新，结果仍在库里可取回（业务完整性优先于连接稳定性）。
 *
 * 执行方式：任务行写入后，在同一 API 进程里以脱离请求的 Promise 执行；执行中每隔一段时间刷新心跳。
 * 进程重启等原因导致心跳长时间未刷新的任务，在下一次查询或发起时被标为失败（不做启动时清扫，多实例部署也安全）。
 */
import crypto from 'node:crypto';
import { DomainError, errorMessage } from '../../domain/src/common/errors.ts';
import type {
  LongJobKind,
  LongJobProgress,
  LongJobRecord,
  LongJobStatus,
} from '../../domain/src/ports/long-jobs.ts';
import type { UseCaseContext } from './context.ts';

/** 执行中刷新心跳的间隔。 */
export const LONG_JOB_HEARTBEAT_MS = 20_000;
/** 心跳超过这么久未刷新，视为已中断（远大于心跳间隔，容忍偶发的写库延迟）。 */
export const LONG_JOB_STALE_SECONDS = 90;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_JOB_MESSAGE = '任务已中断（服务重启或进程异常），请重新发起';

/** 返回给页面的任务视图（不含创建人等内部字段）。 */
export interface LongJobView {
  id: string;
  kind: LongJobKind;
  status: LongJobStatus;
  progress: LongJobProgress | null;
  result: unknown;
  errorMessage: string | null;
  traceId: string;
  createdAt: string;
  finishedAt: string | null;
}

function toView(job: LongJobRecord): LongJobView {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    progress: job.progress,
    result: job.result,
    errorMessage: job.errorMessage,
    traceId: job.traceId,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}

/** 报告阶段进度（如「读取文件」「AI 编译」「保存」）；写库按调用顺序串行，失败只记日志不影响任务。 */
export type LongJobReporter = (stage: string, detail?: string) => void;

export interface LongJobSpec<T> {
  kind: LongJobKind;
  /** 任务作用的对象，用于「同一对象同一种任务只能有一个在执行」。 */
  targetType: string;
  targetId: string;
  /** 写入任务行时的初始进度。 */
  initialProgress: LongJobProgress;
  run: (report: LongJobReporter) => Promise<T>;
}

/**
 * 发起长任务：先把中断的旧任务标为失败，再确认同一对象没有同类任务在执行，写入任务行后在后台执行。
 * 返回刚写入的任务（状态为执行中）。执行结果与错误都写回任务行，不会抛给调用方。
 */
export async function startLongJob<T>(
  ctx: UseCaseContext,
  spec: LongJobSpec<T>,
): Promise<LongJobView> {
  const repo = ctx.repos.longJobs;
  await repo.failStaleJobs(LONG_JOB_STALE_SECONDS, STALE_JOB_MESSAGE);
  const conflict = () =>
    new DomainError('JOB_IN_PROGRESS', '该对象已有同类任务在执行，请等它完成后再试');
  if (await repo.findRunningJob(spec.kind, spec.targetType, spec.targetId)) throw conflict();

  const jobId = crypto.randomUUID();
  try {
    await repo.createJob({
      id: jobId,
      kind: spec.kind,
      targetType: spec.targetType,
      targetId: spec.targetId,
      progress: spec.initialProgress,
      traceId: ctx.traceId,
      createdBy: ctx.actor.id,
    });
  } catch (err) {
    // 两个请求同时通过上面的检查时，由唯一索引兜底；此时按冲突返回
    if (await repo.findRunningJob(spec.kind, spec.targetType, spec.targetId)) throw conflict();
    throw err;
  }
  const created = await repo.findJobById(jobId);
  if (!created) throw new Error(`long job ${jobId} not found after insert`);

  ctx.log.info('long_job.started', { jobId, kind: spec.kind, targetId: spec.targetId });
  void executeLongJob(ctx, jobId, spec);
  return toView(created);
}

async function executeLongJob<T>(
  ctx: UseCaseContext,
  jobId: string,
  spec: LongJobSpec<T>,
): Promise<void> {
  const repo = ctx.repos.longJobs;
  const startedAt = Date.now();
  let progressChain: Promise<void> = Promise.resolve();
  const report: LongJobReporter = (stage, detail) => {
    progressChain = progressChain
      .then(() => repo.updateProgress(jobId, detail ? { stage, detail } : { stage }))
      .catch((err) => ctx.log.warn('long_job.progress_failed', { jobId, err }));
  };
  const heartbeat = setInterval(() => {
    repo.touchJob(jobId).catch((err) => ctx.log.warn('long_job.heartbeat_failed', { jobId, err }));
  }, LONG_JOB_HEARTBEAT_MS);
  heartbeat.unref?.();

  try {
    let outcome:
      | { status: 'SUCCEEDED'; result: unknown }
      | { status: 'FAILED'; errorMessage: string };
    try {
      const result = await spec.run(report);
      outcome = { status: 'SUCCEEDED', result };
    } catch (err) {
      if (err instanceof DomainError) {
        ctx.log.warn('long_job.failed', { jobId, kind: spec.kind, code: err.code, err });
        outcome = { status: 'FAILED', errorMessage: err.message };
      } else {
        ctx.log.error('long_job.crashed', { jobId, kind: spec.kind, err });
        // 与原先流式接口一致：非业务错误也给出原消息；追踪号由页面从任务的 traceId 补上
        outcome = { status: 'FAILED', errorMessage: errorMessage(err, '任务执行失败') };
      }
    }
    // 先让进度写完，避免进度更新落在最终状态之后
    await progressChain;
    const changed = await repo.finishJob(jobId, outcome);
    ctx.log.info('long_job.finished', {
      jobId,
      kind: spec.kind,
      status: outcome.status,
      durationMs: Date.now() - startedAt,
      // 已被标为中断时 changed 为 false：结果不再覆盖失败状态，避免页面看到状态来回变
      recorded: changed,
    });
  } catch (err) {
    ctx.log.error('long_job.finish_failed', { jobId, kind: spec.kind, err });
  } finally {
    clearInterval(heartbeat);
  }
}

/** 查询任务：只有发起人能看到自己的任务；别人的任务与不存在的任务一样返回「任务不存在」。 */
export async function getLongJob(
  ctx: UseCaseContext,
  input: { jobId: string },
): Promise<LongJobView> {
  const repo = ctx.repos.longJobs;
  const jobId = String(input.jobId);
  // 任务号是 UUID；格式不对直接按不存在处理（PostgreSQL 的 uuid 列遇到非法值会报错）
  if (!UUID_PATTERN.test(jobId)) throw new DomainError('NOT_FOUND', '任务不存在');
  await repo.failStaleJobs(LONG_JOB_STALE_SECONDS, STALE_JOB_MESSAGE);
  const job = await repo.findJobById(jobId);
  if (!job || job.createdBy !== ctx.actor.id) throw new DomainError('NOT_FOUND', '任务不存在');
  return toView(job);
}
