import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ApiError, apiFetch, apiSsePost } from '../api.ts';
import {
  describeThrown,
  installGlobalErrorReporting,
  MAX_REPORTS_PER_PAGE,
  reportClientError,
  resetClientErrorReports,
} from '../error-report.ts';
import { errorMessage, shortTraceId, withTraceId } from '../errors.ts';

type Call = { url: string; init: RequestInit };
const realFetch = globalThis.fetch;
let calls: Call[] = [];

function stubFetch(respond: (call: Call) => Response | Promise<Response>) {
  calls = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
}

const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);

beforeEach(() => {
  (globalThis as { window?: unknown }).window = { location: { pathname: '/reviews/42' } };
  resetClientErrorReports();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('界面错误提示', () => {
  test('服务端故障与网络失败附上 8 位追踪号，业务校验错误不附', () => {
    const trace = '0123456789abcdef-trace';
    expect(errorMessage(new ApiError('INTERNAL_ERROR', '服务器内部错误', 500, trace))).toBe(
      '服务器内部错误（追踪号 01234567）',
    );
    expect(errorMessage(new ApiError('NETWORK_ERROR', '网络连接失败', 0, trace))).toBe(
      '网络连接失败（追踪号 01234567）',
    );
    expect(errorMessage(new ApiError('VALIDATION_ERROR', '名称不能为空', 400, trace))).toBe(
      '名称不能为空',
    );
    expect(errorMessage(new Error('普通异常'), '失败')).toBe('普通异常');
    expect(errorMessage(null, '失败')).toBe('失败');
    expect(withTraceId('处理失败', undefined)).toBe('处理失败');
    expect(shortTraceId(trace)).toBe('01234567');
  });
});

describe('apiFetch / apiSsePost 的追踪号', () => {
  test('每次请求带 X-Trace-Id；响应不是 JSON 时（如代理 502）用自己发出的追踪号', async () => {
    stubFetch(() => new Response('<html>Bad Gateway</html>', { status: 502 }));
    const err = await apiFetch('/reviews').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    const sent = header(calls[0], 'X-Trace-Id');
    expect(sent).toBeTruthy();
    expect((err as ApiError).traceId).toBe(sent!);
    expect((err as ApiError).httpStatus).toBe(502);
  });

  test('服务端回了追踪号时以服务端为准', async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({
            code: 'INTERNAL_ERROR',
            message: '服务器内部错误',
            data: null,
            traceId: 'server-trace-1',
          }),
          { status: 500 },
        ),
    );
    const err = (await apiFetch('/x').catch((e: unknown) => e)) as ApiError;
    expect(err.traceId).toBe('server-trace-1');
  });

  test('网络不通变成 NETWORK_ERROR（带追踪号）；主动取消原样抛出', async () => {
    stubFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    const err = (await apiFetch('/x').catch((e: unknown) => e)) as ApiError;
    expect(err.code).toBe('NETWORK_ERROR');
    expect(err.httpStatus).toBe(0);
    expect(err.traceId).toBe(header(calls[0], 'X-Trace-Id')!);

    stubFetch(() => {
      throw new DOMException('aborted', 'AbortError');
    });
    const aborted = await apiFetch('/x').catch((e: unknown) => e);
    expect((aborted as DOMException).name).toBe('AbortError');
  });

  test('流式接口中途出错：onError 拿到服务端的追踪号', async () => {
    stubFetch(
      () =>
        new Response(
          'event: stage\ndata: {"stage":"a"}\n\nevent: error\ndata: {"message":"模型调用失败","traceId":"sse-trace-9"}\n\n',
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        ),
    );
    const errors: [string, string | undefined][] = [];
    await apiSsePost('/x', {}, { onError: (m, t) => errors.push([m, t]) });
    expect(errors).toEqual([['模型调用失败', 'sse-trace-9']]);
  });
});

describe('前端错误回报', () => {
  test('发到 /client-errors，错误编号放在 X-Trace-Id；同一错误只报一次', async () => {
    stubFetch(() => new Response(null, { status: 204 }));
    const cause = new ApiError('INTERNAL_ERROR', '服务器内部错误', 500, 'api-trace-7');
    const id1 = reportClientError(
      { kind: 'unhandledrejection', message: 'boom', stack: 'Error: boom\n    at f (a.js:1:1)' },
      cause,
    );
    const id2 = reportClientError({
      kind: 'unhandledrejection',
      message: 'boom',
      stack: 'Error: boom\n    at f (a.js:1:1)',
    });
    expect(id2).toBe(id1);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/v1/client-errors');
    expect(header(calls[0], 'X-Trace-Id')).toBe(id1);
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
      kind: 'unhandledrejection',
      message: 'boom',
      path: '/reviews/42',
      apiTraceId: 'api-trace-7',
      apiCode: 'INTERNAL_ERROR',
    });
  });

  test('每页最多回报固定条数；回报失败不抛错', async () => {
    stubFetch(() => Promise.reject(new TypeError('offline')));
    for (let i = 0; i < MAX_REPORTS_PER_PAGE + 5; i++) {
      expect(() => reportClientError({ kind: 'error', message: `e${i}` })).not.toThrow();
    }
    expect(calls).toHaveLength(MAX_REPORTS_PER_PAGE);
  });

  test('describeThrown 处理各种被抛出的值', () => {
    expect(describeThrown(new Error('x')).message).toBe('x');
    expect(describeThrown('字符串').message).toBe('字符串');
    expect(describeThrown({ a: 1 }).message).toBe('{"a":1}');
    expect(describeThrown(undefined).message).toBe('undefined');
  });

  test('全局监听：未捕获异常与未处理的拒绝都会回报，浏览器噪声忽略', () => {
    stubFetch(() => new Response(null, { status: 204 }));
    const target = new EventTarget();
    installGlobalErrorReporting(target as unknown as Window);

    const errorEvent = Object.assign(new Event('error'), {
      error: new Error('render kaboom'),
      message: 'render kaboom',
    });
    target.dispatchEvent(errorEvent);
    const rejection = Object.assign(new Event('unhandledrejection'), { reason: 'rejected!' });
    target.dispatchEvent(rejection);
    const noise = Object.assign(new Event('error'), {
      error: null,
      message: 'ResizeObserver loop completed with undelivered notifications.',
    });
    target.dispatchEvent(noise);

    const bodies = calls.map((c) => JSON.parse(String(c.init.body)));
    expect(bodies.map((b) => [b.kind, b.message])).toEqual([
      ['error', 'render kaboom'],
      ['unhandledrejection', 'rejected!'],
    ]);
  });
});
