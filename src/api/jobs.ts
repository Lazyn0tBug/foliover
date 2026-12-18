// 长任务：评分模型 AI 调整、Excel 导入等耗时操作发起后立即返回任务，页面轮询 GET /jobs/:jobId 取进度与结果。
// 结果存在服务端，断线、刷新都不会丢；网络短暂中断时轮询会自动重试。
import type * as longJobs from '../../packages/application/src/long-jobs.ts';
import { ApiError } from '../lib/api.ts';
import { type CallOptions, type UseCaseResult, getJson, seg } from './http.ts';

export type LongJob = UseCaseResult<typeof longJobs.getLongJob>;
/** 发起长任务的接口统一返回 { job }。 */
export interface StartedJob {
  job: LongJob;
}

export const getJob = (jobId: string, opts?: CallOptions) =>
  getJson<LongJob>(`/jobs/${seg(jobId)}`, opts);

/** 轮询间隔。 */
export const JOB_POLL_INTERVAL_MS = 1500;

export interface WaitForJobOptions {
  signal?: AbortSignal;
  /** 每次取到任务时回报当前阶段。 */
  onProgress?: (progress: NonNullable<LongJob['progress']>) => void;
  /** 网络中断时回调 true（轮询继续重试），恢复后回调 false。 */
  onConnectionChange?: (lost: boolean) => void;
  intervalMs?: number;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 网络断开或服务暂时不可用（如重启中、网关 502/503/504）：继续重试；其余错误（如会话过期、任务不存在）直接抛出。 */
function isTransient(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return (
    err.code === 'NETWORK_ERROR' ||
    err.httpStatus === 502 ||
    err.httpStatus === 503 ||
    err.httpStatus === 504
  );
}

/**
 * 轮询直到任务结束：成功返回结果；失败抛出 ApiError（code 为 JOB_FAILED，带任务的追踪号）。
 * 取消（signal）时抛出 AbortError，调用方在组件卸载时取消即可。
 */
export async function waitForJob<T>(started: LongJob, opts: WaitForJobOptions = {}): Promise<T> {
  const interval = opts.intervalMs ?? JOB_POLL_INTERVAL_MS;
  let job = started;
  let lost = false;
  for (;;) {
    if (job.progress) opts.onProgress?.(job.progress);
    if (job.status === 'SUCCEEDED') return job.result as T;
    if (job.status === 'FAILED') {
      throw new ApiError('JOB_FAILED', job.errorMessage || '任务执行失败', 0, job.traceId);
    }
    await sleep(interval, opts.signal);
    try {
      job = await getJob(job.id, { signal: opts.signal });
      if (lost) {
        lost = false;
        opts.onConnectionChange?.(false);
      }
    } catch (err) {
      if (!isTransient(err)) throw err;
      if (!lost) {
        lost = true;
        opts.onConnectionChange?.(true);
      }
    }
  }
}
