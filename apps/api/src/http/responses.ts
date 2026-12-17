/**
 * 统一响应与错误记录：成功响应 sendOk、错误响应 sendError（按错误性质记日志）、
 * 流式推送开始后的错误 reportStreamError，以及请求日志器与请求定位信息。
 */
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { matchedRoutes } from 'hono/route';
import { DomainError, errorMessage } from '../../../../packages/domain/src/common/errors.ts';
import {
  log as rootLog,
  type EventLogger,
} from '../../../../packages/infrastructure/src/logger.ts';
import type { AppContext } from './context.ts';

export function sendOk<T>(c: AppContext, data: T, status: ContentfulStatusCode = 200): Response {
  const traceId = c.get('traceId') ?? 'unknown';
  return c.json(
    {
      code: status === 202 ? 'ACCEPTED' : 'OK',
      message: 'success',
      data,
      traceId,
    },
    status,
  );
}

/** 取本请求的日志器（未经过 traceMiddleware 时退回全局日志器）。 */
export function requestLog(c: AppContext): EventLogger {
  return c.get('log') ?? rootLog;
}

/**
 * 实际处理本请求的接口模板（如 `/api/v1/reviews/:id`）。
 * 中间件和兜底路由（`use`、`all`）的 method 是 ALL，跳过；第一条按方法注册的路由就是响应者。
 * 没有命中任何接口时（404）退回实际路径。
 */
function handlerRoute(c: AppContext): string {
  return matchedRoutes(c).find((r) => r.method !== 'ALL')?.path ?? c.req.path;
}

/** 请求的定位信息：方法、接口模板、用户、客户端 IP。 */
export function requestFields(c: AppContext): Record<string, unknown> {
  return {
    method: c.req.method,
    route: handlerRoute(c),
    path: c.req.path,
    userId: c.get('currentUser')?.id ?? null,
    ip: c.get('clientIp') ?? null,
  };
}

/**
 * 把异常转换成统一的错误响应，并按性质记日志：
 * - 业务错误（DomainError）：错误码记入请求日志（http.request 的 code 字段）；
 *   权限拒绝（含来源校验拦截）另记一条 warn security.forbidden；5xx 的业务错误记 error。
 * - 其他异常：记 error http.unhandled_error，带完整堆栈，响应里只给通用提示与 traceId。
 */
export function sendError(c: AppContext, err: unknown): Response {
  const traceId = c.get('traceId') ?? 'unknown';
  if (err instanceof DomainError) {
    c.set('errorCode', err.code);
    if (err.code === 'FORBIDDEN_ROLE') {
      requestLog(c).warn('security.forbidden', {
        ...requestFields(c),
        code: err.code,
        reason: err.message,
      });
    } else if (err.httpStatus >= 500) {
      requestLog(c).error('http.domain_error', { ...requestFields(c), code: err.code, err });
    }
    return c.json(
      {
        code: err.code,
        message: err.message,
        data: err.details ? { details: err.details } : null,
        traceId,
      },
      err.httpStatus as ContentfulStatusCode,
    );
  }

  c.set('errorCode', 'INTERNAL_ERROR');
  requestLog(c).error('http.unhandled_error', { ...requestFields(c), err });
  return c.json(
    {
      code: 'INTERNAL_ERROR',
      message: '服务处理异常，请稍后重试',
      data: null,
      traceId,
    },
    500,
  );
}

/**
 * 流式推送（SSE）开始后出的错不会再经过 sendError：在这里记日志，并返回给前端的提示文字。
 * 业务错误记 warn（带错误码），其他异常记 error（带堆栈）。
 */
export function reportStreamError(c: AppContext, err: unknown, fallback: string): string {
  if (err instanceof DomainError) {
    requestLog(c).warn('http.stream_failed', { ...requestFields(c), code: err.code, err });
    return err.message;
  }
  requestLog(c).error('http.stream_failed', { ...requestFields(c), err });
  return errorMessage(err, fallback);
}
