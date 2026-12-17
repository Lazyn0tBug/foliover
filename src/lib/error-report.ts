// 前端错误回报：把浏览器里未捕获的异常和页面渲染崩溃发到 POST /api/v1/client-errors，写进服务端日志。
// 回报本身失败时静默放弃，绝不再抛错或再回报，避免循环。
import { ApiError, getMemorySessionToken, newTraceId } from './api.ts';

export type ClientErrorKind = 'render' | 'error' | 'unhandledrejection';

export interface ClientErrorReport {
  kind: ClientErrorKind;
  message: string;
  stack?: string;
  componentStack?: string;
}

/** 每次打开页面最多回报的条数（去重后），防止一个循环里的错误刷满日志。 */
export const MAX_REPORTS_PER_PAGE = 20;

/** 已回报的错误：同一错误只报一次，再次出现时返回第一次的编号。 */
const reported = new Map<string, string>();

/** 测试用：清空去重记录。 */
export function resetClientErrorReports(): void {
  reported.clear();
}

function dedupeKey(r: ClientErrorReport): string {
  const firstFrame = r.stack?.split('\n').find((l) => l.trim().startsWith('at ')) ?? '';
  return `${r.kind}|${r.message}|${firstFrame.trim()}`;
}

/**
 * 回报一个前端错误，返回错误编号（也就是服务端日志里的 traceId）。
 * 若错误来自某次接口请求（ApiError），一并带上那次请求的追踪号与错误码。
 */
export function reportClientError(report: ClientErrorReport, cause?: unknown): string {
  const key = dedupeKey(report);
  const existing = reported.get(key);
  if (existing) return existing;

  const reportId = newTraceId();
  if (reported.size >= MAX_REPORTS_PER_PAGE) return reportId;
  reported.set(key, reportId);

  const body = {
    ...report,
    path: window.location.pathname,
    ...(cause instanceof ApiError ? { apiTraceId: cause.traceId, apiCode: cause.code } : {}),
  };
  const headers = new Headers({ 'Content-Type': 'application/json', 'X-Trace-Id': reportId });
  const token = getMemorySessionToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  try {
    void fetch('/api/v1/client-errors', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      credentials: 'include',
      // 页面正在关闭或刷新时也尽量送出
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // fetch 本身同步抛错（极少见）时也不影响页面
  }
  return reportId;
}

/** 把任意被抛出的值整理成回报内容。 */
export function describeThrown(value: unknown): { message: string; stack?: string } {
  if (value instanceof Error) {
    return { message: value.message || value.name || '未知错误', stack: value.stack };
  }
  if (typeof value === 'string') return { message: value };
  try {
    return { message: JSON.stringify(value) ?? String(value) };
  } catch {
    return { message: String(value) };
  }
}

/** 浏览器自身的已知噪声，不回报。 */
const IGNORED_MESSAGES = [/ResizeObserver loop/];

let installed = false;

/** 监听全局未捕获的异常与未处理的 Promise 拒绝，页面入口调用一次。 */
export function installGlobalErrorReporting(target: Window = window): void {
  if (installed) return;
  installed = true;

  target.addEventListener('error', (event: ErrorEvent) => {
    const { message, stack } = describeThrown(event.error ?? event.message);
    if (IGNORED_MESSAGES.some((re) => re.test(message))) return;
    reportClientError({ kind: 'error', message, stack }, event.error);
  });

  target.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    const { message, stack } = describeThrown(event.reason);
    if (IGNORED_MESSAGES.some((re) => re.test(message))) return;
    reportClientError({ kind: 'unhandledrejection', message, stack }, event.reason);
  });
}
