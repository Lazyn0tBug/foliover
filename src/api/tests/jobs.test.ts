import { afterEach, describe, expect, test } from 'bun:test';
import {
  JOB_RESUME_WINDOW_MS,
  type LongJob,
  type SeenJobStore,
  isJobSeen,
  markJobSeen,
  shouldResumeJob,
  waitForJob,
} from '../jobs.ts';
import { ApiError } from '../../lib/api.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function job(overrides: Partial<LongJob> = {}): LongJob {
  return {
    id: 'job-1',
    kind: 'DASHBOARD_ANALYSIS',
    status: 'RUNNING',
    progress: { stage: 'PREPARING', detail: '正在分析' },
    result: null,
    errorMessage: null,
    traceId: 'trace-job-1',
    createdAt: '2026-12-18T00:00:00.000Z',
    finishedAt: null,
    ...overrides,
  };
}

/** 依次返回给定的响应（最后一个重复使用）。 */
function stubResponses(responses: Array<() => Response>) {
  let i = 0;
  globalThis.fetch = (async () => {
    const next = responses[Math.min(i, responses.length - 1)]!;
    i += 1;
    return next();
  }) as unknown as typeof fetch;
}

const ok = (data: unknown) => () =>
  new Response(JSON.stringify({ code: 'OK', message: 'success', data, traceId: 't' }), {
    status: 200,
  });

function memoryStore(): SeenJobStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

describe('waitForJob', () => {
  test('轮询到成功返回结果；网关 502 与断网期间继续重试并报告连接状态', async () => {
    stubResponses([
      () => new Response('<html>Bad Gateway</html>', { status: 502 }),
      () => {
        throw new TypeError('Failed to fetch');
      },
      ok(job({ progress: { stage: 'TOOL_EXECUTED' } })),
      ok(job({ status: 'SUCCEEDED', result: { id: 'a1' } })),
    ]);
    const stages: string[] = [];
    const connection: boolean[] = [];
    const result = await waitForJob<{ id: string }>(job(), {
      intervalMs: 1,
      onProgress: (p) => stages.push(p.stage),
      onConnectionChange: (lost) => connection.push(lost),
    });
    expect(result).toEqual({ id: 'a1' });
    expect(connection).toEqual([true, false]);
    expect(stages[0]).toBe('PREPARING');
    expect(stages).toContain('TOOL_EXECUTED');
  });

  test('任务失败抛 JOB_FAILED，带任务的追踪号；已结束的任务不再请求', async () => {
    let fetched = false;
    globalThis.fetch = (async () => {
      fetched = true;
      return new Response('{}');
    }) as unknown as typeof fetch;
    const err = (await waitForJob(
      job({ status: 'FAILED', errorMessage: '分析未能生成：模型超时' }),
    ).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('JOB_FAILED');
    expect(err.message).toBe('分析未能生成：模型超时');
    expect(err.traceId).toBe('trace-job-1');
    expect(await waitForJob(job({ status: 'SUCCEEDED', result: 7 }))).toBe(7);
    expect(fetched).toBe(false);
  });

  test('非临时错误（如任务不存在）直接抛出；取消时抛 AbortError', async () => {
    stubResponses([
      () =>
        new Response(
          JSON.stringify({ code: 'NOT_FOUND', message: '任务不存在', data: null, traceId: 't' }),
          { status: 404 },
        ),
    ]);
    const err = (await waitForJob(job(), { intervalMs: 1 }).catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('NOT_FOUND');

    const controller = new AbortController();
    const waiting = waitForJob(job(), { intervalMs: 50, signal: controller.signal });
    controller.abort();
    expect(((await waiting.catch((e: unknown) => e)) as DOMException).name).toBe('AbortError');
  });
});

describe('重新打开页面时是否接回任务', () => {
  const now = Date.parse('2026-12-18T12:00:00.000Z');

  test('执行中的总是接回；已结束的只在 24 小时内且没看过时接回', () => {
    const store = memoryStore();
    expect(shouldResumeJob(null, now, store)).toBe(false);
    expect(shouldResumeJob(job({ createdAt: '2026-01-01T00:00:00.000Z' }), now, store)).toBe(true);

    const finished = job({ status: 'FAILED', finishedAt: '2026-12-18T11:00:00.000Z' });
    expect(shouldResumeJob(finished, now, store)).toBe(true);
    markJobSeen(finished.id, store);
    expect(isJobSeen(finished.id, store)).toBe(true);
    expect(shouldResumeJob(finished, now, store)).toBe(false);

    const old = job({
      id: 'job-old',
      status: 'SUCCEEDED',
      finishedAt: new Date(now - JOB_RESUME_WINDOW_MS - 1000).toISOString(),
    });
    expect(shouldResumeJob(old, now, store)).toBe(false);
    // SQLite 写法（不带时区，按 UTC）也能解析
    expect(
      shouldResumeJob(
        job({ id: 'job-sqlite', status: 'SUCCEEDED', finishedAt: '2026-12-18 11:30:00' }),
        now,
        store,
      ),
    ).toBe(true);
  });

  test('「已看过」只保留最近 100 个任务号；存储不可用时不报错', () => {
    const store = memoryStore();
    for (let i = 0; i < 120; i++) markJobSeen(`j${i}`, store);
    const kept = JSON.parse([...store.data.values()][0]!) as string[];
    expect(kept).toHaveLength(100);
    expect(kept[0]).toBe('j20');
    expect(isJobSeen('j0', store)).toBe(false);
    expect(isJobSeen('j119', store)).toBe(true);

    store.data.set([...store.data.keys()][0]!, 'not json');
    expect(isJobSeen('j119', store)).toBe(false);
    markJobSeen('x', null);
    expect(isJobSeen('x', null)).toBe(false);
  });
});
