// 长任务：评分模型 AI 调整、Excel 导入、看板分析、手动备份等耗时操作发起后立即返回任务，
// 页面轮询 GET /jobs/:jobId 取进度与结果。结果存在服务端，断线、刷新都不会丢；网络短暂中断时轮询会自动重试。
// 页面重新打开时用 findJobToResume 找回自己最近一次同类任务：执行中的接着轮询，刚结束且没看过的补一次提示。
import type * as longJobs from '../../packages/application/src/long-jobs.ts';
import type { LongJobKind } from '../../packages/domain/src/ports/long-jobs.ts';
import { ApiError, parseServerTime } from '../lib/api.ts';
import { type CallOptions, type UseCaseResult, getJson, seg, withQuery } from './http.ts';

export type { LongJobKind };

export type LongJob = UseCaseResult<typeof longJobs.getLongJob>;
/** 发起长任务的接口统一返回 { job }。 */
export interface StartedJob {
  job: LongJob;
}

export const getJob = (jobId: string, opts?: CallOptions) =>
  getJson<LongJob>(`/jobs/${seg(jobId)}`, opts);

/** 自己对某对象发起的同一种任务里最近的一次；没有为 null。 */
export const getLatestJob = (kind: LongJobKind, targetId: string, opts?: CallOptions) =>
  getJson<{ job: LongJob | null }>(withQuery('/jobs/latest', { kind, targetId }), opts);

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

// ---- 页面重新打开时接回任务 ----

/** 结束多久以内、还没看过的任务，重新打开页面时补一次提示。 */
export const JOB_RESUME_WINDOW_MS = 24 * 3600 * 1000;
const SEEN_KEY = 'foliover:long-jobs:seen';
/** 记下的「已看过」任务号最多保留这么多个（只用来判断要不要补提示，旧的丢掉无妨）。 */
const SEEN_LIMIT = 100;

/** localStorage 的子集，便于测试时换成内存实现。 */
export interface SeenJobStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStore(): SeenJobStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // 浏览器禁用存储时访问 localStorage 会抛错；此时不记「已看过」，最多重复提示一次
    return null;
  }
}

function readSeen(store: SeenJobStore | null): string[] {
  if (!store) return [];
  try {
    const parsed: unknown = JSON.parse(store.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * 记下「这个任务的结果已经给用户看过」，之后重新打开页面不再补提示。
 * 页面在展示结果（成功或失败）时调用；只存任务号，不存内容。
 */
export function markJobSeen(jobId: string, store: SeenJobStore | null = defaultStore()): void {
  if (!store) return;
  const seen = readSeen(store).filter((id) => id !== jobId);
  seen.push(jobId);
  try {
    store.setItem(SEEN_KEY, JSON.stringify(seen.slice(-SEEN_LIMIT)));
  } catch {
    // 存储已满或被禁用：忽略
  }
}

export function isJobSeen(jobId: string, store: SeenJobStore | null = defaultStore()): boolean {
  return readSeen(store).includes(jobId);
}

/**
 * 判断最近一次任务要不要接回：执行中的接着轮询；已结束、没看过、且在 24 小时内结束的补一次提示；
 * 其余（看过的、太久以前的）不再打扰。now 与 store 只为测试注入。
 */
export function shouldResumeJob(
  job: LongJob | null,
  now: number = Date.now(),
  store: SeenJobStore | null = defaultStore(),
): job is LongJob {
  if (!job) return false;
  if (job.status === 'RUNNING') return true;
  if (isJobSeen(job.id, store)) return false;
  const ended = parseServerTime(job.finishedAt ?? job.createdAt);
  return ended !== null && now - ended.getTime() <= JOB_RESUME_WINDOW_MS;
}

/** 取最近一次同类任务并按 shouldResumeJob 判断；不需要接回时返回 null。 */
export async function findJobToResume(
  kind: LongJobKind,
  targetId: string,
  opts?: CallOptions,
): Promise<LongJob | null> {
  const { job } = await getLatestJob(kind, targetId, opts);
  return shouldResumeJob(job) ? job : null;
}
