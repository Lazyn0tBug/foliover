import { afterEach, describe, expect, test } from 'bun:test';
import { ApiError, apiDownload, apiFetch, apiSsePost, onSessionExpired } from '../api.ts';
import { sessionExpiredNotice } from '../../app/session-expiry.ts';

const realFetch = globalThis.fetch;
let unsubscribe: (() => void) | null = null;
afterEach(() => {
  globalThis.fetch = realFetch;
  unsubscribe?.();
  unsubscribe = null;
});

function respondWith(status: number, message: string) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: 'X', message, data: null, traceId: 't' }), {
      status,
    })) as unknown as typeof fetch;
}

function listen(): string[] {
  const seen: string[] = [];
  unsubscribe = onSessionExpired((m) => seen.push(m));
  return seen;
}

describe('登录失效通知', () => {
  test('普通请求收到 401 时通知订阅者，并照常抛 ApiError', async () => {
    const seen = listen();
    respondWith(401, '登录会话已过期或已被注销');
    const err = (await apiFetch('/projects').catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.httpStatus).toBe(401);
    expect(seen).toEqual(['登录会话已过期或已被注销']);
  });

  test('下载与流式请求收到 401 也通知', async () => {
    const seen = listen();
    respondWith(401, '未登录');
    await apiDownload('/executions/x/export', 'r.xlsx').catch(() => undefined);
    await apiSsePost('/copilot/x', {}, {}).catch(() => undefined);
    expect(seen).toEqual(['未登录', '未登录']);
  });

  test('登录、退出接口的 401 不算失效；其他状态码不通知', async () => {
    const seen = listen();
    respondWith(401, '账号或密码错误');
    await apiFetch('/auth/login', { method: 'POST' }).catch(() => undefined);
    await apiFetch('/auth/logout?x=1', { method: 'POST' }).catch(() => undefined);
    respondWith(403, '当前账号缺少执行此操作的平台权限');
    await apiFetch('/admin/users').catch(() => undefined);
    respondWith(400, '原密码不正确');
    await apiFetch('/auth/change-password', { method: 'POST' }).catch(() => undefined);
    expect(seen).toEqual([]);
  });

  test('取消订阅后不再通知', async () => {
    const seen = listen();
    unsubscribe?.();
    unsubscribe = null;
    respondWith(401, '未登录');
    await apiFetch('/projects').catch(() => undefined);
    expect(seen).toEqual([]);
  });

  test('登录页说明不把「请重新登录」说两遍', () => {
    expect(sessionExpiredNotice('登录会话已过期或已被注销')).toBe(
      '登录会话已过期或已被注销。请重新登录，登录后回到刚才的页面。',
    );
    expect(sessionExpiredNotice('未登录或会话已失效，请重新登录')).toBe(
      '未登录或会话已失效。请重新登录，登录后回到刚才的页面。',
    );
    expect(sessionExpiredNotice('')).toBe('登录已失效。请重新登录，登录后回到刚才的页面。');
  });
});
