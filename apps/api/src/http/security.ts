/**
 * 来源校验与安全响应头：修改类请求的 Origin / Referer 核对（防跨站请求伪造），
 * 以及禁止嗅探、限制嵌入、限制 Referer 的响应头。
 */
import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { DomainError } from '../../../../packages/domain/src/common/errors.ts';
import { readEnv } from '../../../../packages/infrastructure/src/env.ts';
import type { AppContext, AppEnv } from './context.ts';
import { sendError } from './responses.ts';
import { SESSION_COOKIE_NAME } from './session.ts';

export const originCsrfGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  const method = c.req.method;
  const mutating =
    method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  if (!mutating || !c.req.path.startsWith('/api/')) {
    await next();
    return;
  }

  const origin = c.req.header('origin');
  const referer = c.req.header('referer');
  const trustProxy = readEnv().TRUST_PROXY_HOPS > 0;
  const expectedHost = (
    (trustProxy ? c.req.header('x-forwarded-host') : undefined) ||
    c.req.header('host') ||
    ''
  )
    .split(',')[0]
    .trim();

  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (expectedHost && originHost !== expectedHost) {
        return sendError(
          c,
          new DomainError(
            'FORBIDDEN_ROLE',
            '请求来源与当前服务主机不一致（Origin CSRF 校验拦截）',
            403,
          ),
        );
      }
    } catch {
      return sendError(c, new DomainError('FORBIDDEN_ROLE', 'Origin 请求头格式无效', 403));
    }
  } else if (referer) {
    try {
      const refHost = new URL(referer).host;
      if (expectedHost && refHost !== expectedHost) {
        return sendError(c, new DomainError('FORBIDDEN_ROLE', 'Referer 来源校验未通过', 403));
      }
    } catch {
      return sendError(c, new DomainError('FORBIDDEN_ROLE', 'Referer 格式无效', 403));
    }
  } else if (getCookie(c, SESSION_COOKIE_NAME) && !hasBearerToken(c)) {
    // 浏览器靠 Cookie 自动带上登录状态，跨站伪造的请求也会带上；这类请求必须能核对来源。
    // 用 Bearer 令牌的请求（脚本、内存令牌通道）不会被跨站自动带上，不受此限。
    return sendError(
      c,
      new DomainError('FORBIDDEN_ROLE', '请求缺少 Origin / Referer，无法核对来源', 403),
    );
  }

  await next();
};

function hasBearerToken(c: AppContext): boolean {
  return Boolean(c.req.header('authorization')?.startsWith('Bearer '));
}

/**
 * 安全响应头：禁止 MIME 嗅探；只允许同源页面嵌入（防点击劫持）；跨站跳转不带完整地址。
 */
export const securityHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  c.res.headers.set('X-Content-Type-Options', 'nosniff');
  c.res.headers.set('X-Frame-Options', 'SAMEORIGIN');
  c.res.headers.set('Content-Security-Policy', "frame-ancestors 'self'");
  c.res.headers.set('Referrer-Policy', 'same-origin');
};
