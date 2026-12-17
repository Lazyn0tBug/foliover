import { afterEach, describe, expect, test } from 'bun:test';
import { ApiError, apiDownload, fileNameFromDisposition } from '../api.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('下载', () => {
  test('从 Content-Disposition 取文件名', () => {
    expect(
      fileNameFromDisposition(
        `attachment; filename*=UTF-8''${encodeURIComponent('评审结果 第2轮.xlsx')}`,
        'x.xlsx',
      ),
    ).toBe('评审结果 第2轮.xlsx');
    expect(fileNameFromDisposition('attachment; filename="r.xlsx"', 'x.xlsx')).toBe('r.xlsx');
    expect(fileNameFromDisposition("attachment; filename*=UTF-8''%E0%A4", 'x.xlsx')).toBe('x.xlsx');
    expect(fileNameFromDisposition(null, 'x.xlsx')).toBe('x.xlsx');
  });

  test('出错时抛 ApiError（带服务端的错误信息与追踪号），不把页面带走', async () => {
    let sentTrace: string | null = null;
    globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
      sentTrace = new Headers(init.headers).get('X-Trace-Id');
      return new Response(
        JSON.stringify({
          code: 'SCORING_IN_PROGRESS',
          message: '评审进行中，暂不能导出',
          data: null,
          traceId: 'srv-1',
        }),
        { status: 403 },
      );
    }) as typeof fetch;
    const err = (await apiDownload('/executions/x/export', 'r.xlsx').catch(
      (e: unknown) => e,
    )) as ApiError;
    expect(sentTrace).toBeTruthy();
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('SCORING_IN_PROGRESS');
    expect(err.message).toBe('评审进行中，暂不能导出');
    expect(err.traceId).toBe('srv-1');
  });
});
