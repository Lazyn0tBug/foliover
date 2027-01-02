// 前端访问 /api/v1 的公共部分。各领域文件（account.ts、projects.ts……）里每个接口一个函数，
// 页面只调这些函数，不自己拼网址、不自己写请求体的 JSON。
//
// 响应类型直接取服务端用例的返回值（UseCaseResult），不另外手写一份：
// 路由把用例的返回值原样放进 data 送出，所以用例的返回类型就是接口的响应类型。
// 服务端改了返回的形状，前端用到的地方在 tsc 里直接报错，不会悄悄对不上。
// 只引用类型（import type），打包时不会把服务端代码带进前端（一致性检查第 22 条）。
// 路由里直接拼装的少数响应（登录、退出）在对应文件里手写类型。
import type { z } from 'zod';
import type { Query, Req } from '../../packages/contracts/src/requests.ts';
import { apiFetch, apiUpload } from '../lib/api.ts';
import {
  appDataCache,
  invalidateCacheForMutation,
  resolveCacheTtlMs,
} from '../lib/data-engine/cache.ts';

/** 请求体：与服务端入口检查用的 zod 结构相同（取输入形状）。 */
export type Body<K extends keyof typeof Req> = z.input<(typeof Req)[K]>;

export type QueryValue = string | number | boolean | null | undefined;

/** 查询参数：键名取自服务端的 zod 结构，值都可不填。 */
export type QueryParams<K extends keyof typeof Query> = {
  [P in keyof z.input<(typeof Query)[K]>]?: QueryValue;
};

/** 用例函数 Promise 里的值，就是接口 data 的形状（时间都是 ISO 字符串，见 DOC-04 §3 第 7 点）。 */
export type UseCaseResult<F extends (...args: never[]) => Promise<unknown>> = Awaited<
  ReturnType<F>
>;

/** 每个接口函数最后一个参数：取消信号（配合 useLatestQuery）、keepalive 与跳过缓存。 */
export interface CallOptions {
  signal?: AbortSignal;
  /** 页面关闭时也要发出的请求（如释放修改锁）。 */
  keepalive?: boolean;
  /** 手动刷新时跳过前端只读缓存，直接向服务端取最新数据。 */
  bypassCache?: boolean;
}

/** 路径里的一段（编号、字典类型、配置键）一律编码。 */
export function seg(value: string): string {
  return encodeURIComponent(value);
}

/**
 * 拼查询串：跳过 undefined、null 与空字符串，其余按 String() 写入，顺序同对象的键序。
 * 没有可写的参数时只返回 path。
 */
export function withQuery(path: string, params: Readonly<Record<string, QueryValue>>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    qs.set(key, String(value));
  }
  const text = qs.toString();
  return text ? `${path}?${text}` : path;
}

/** GET，返回 data；命中声明式 TTL 规则时自动走前端 DataCache（含 in-flight 去重）。 */
export function getJson<T>(path: string, opts: CallOptions = {}): Promise<T> {
  const ttlMs = resolveCacheTtlMs(path);
  if (ttlMs > 0 && !opts.keepalive) {
    return appDataCache.fetch(path, () => apiFetch<T>(path), {
      ttlMs,
      bypassCache: opts.bypassCache,
      signal: opts.signal,
    });
  }
  return apiFetch<T>(path, { signal: opts.signal, keepalive: opts.keepalive });
}

/** POST / PUT / PATCH / DELETE；成功后按声明式规则自动失效关联只读缓存。 */
export async function sendJson<T>(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  opts: CallOptions = {},
): Promise<T> {
  const res = await apiFetch<T>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: opts.signal,
    keepalive: opts.keepalive,
  });
  invalidateCacheForMutation(appDataCache, path);
  return res;
}

/** 上传表单（含文件）；成功后同步失效关联只读缓存。 */
export async function sendForm<T>(path: string, form: FormData): Promise<T> {
  const res = await apiUpload<T>(path, form);
  invalidateCacheForMutation(appDataCache, path);
  return res;
}
