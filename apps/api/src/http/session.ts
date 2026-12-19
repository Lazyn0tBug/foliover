/**
 * 登录会话：从 Cookie 或 Bearer 头读取会话令牌、校验会话并放入当前用户（authSessionMiddleware）、
 * 按能力放行（requireCapability），以及会话 Cookie 的写入与清除。
 */
import type { MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { DomainError } from '../../../../packages/domain/src/common/errors.ts';
import type { UserRecord } from '../../../../packages/domain/src/common/types.ts';
import { can, type GateCapability } from '../../../../packages/domain/src/common/permissions.ts';
import type { RepositoryContext } from '../../../../packages/domain/src/ports/repository-context.ts';
import { hashSessionToken } from '../../../../packages/infrastructure/src/security.ts';
import { readEnv } from '../../../../packages/infrastructure/src/env.ts';
import type { AppContext, AppEnv } from './context.ts';
import { sendError } from './responses.ts';

export const SESSION_COOKIE_NAME = 'foliover_session';

/** 请求携带的会话令牌：先看 Cookie，再看 Bearer 头。 */
function readSessionToken(c: AppContext): string | undefined {
  const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
  const authHeader = c.req.header('authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  return cookieToken || bearerToken || undefined;
}

/**
 * 不强制登录的接口用：有有效会话时返回当前用户，否则返回 null，从不抛错。
 * 只用于给日志补充用户编号，不能用来做权限判断。
 */
export async function resolveOptionalUser(
  c: AppContext,
  repos: RepositoryContext,
): Promise<UserRecord | null> {
  const rawToken = readSessionToken(c);
  if (!rawToken) return null;
  try {
    const s = await repos.auth.findSessionWithUserByTokenHash(hashSessionToken(rawToken));
    if (!s || s.revokedAt || new Date(s.expiresAt).getTime() <= Date.now()) return null;
    return s.user.status === 'ACTIVE' ? s.user : null;
  } catch {
    return null;
  }
}

export function authSessionMiddleware(
  repos: RepositoryContext,
  opts?: { allowMustChangePwd?: boolean },
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    try {
      const rawToken = readSessionToken(c);

      if (!rawToken) {
        return sendError(c, new DomainError('UNAUTHORIZED', '未登录或会话已失效，请重新登录'));
      }

      const tokenHash = hashSessionToken(rawToken);
      const sessionWithUser = await repos.auth.findSessionWithUserByTokenHash(tokenHash);

      if (
        !sessionWithUser ||
        sessionWithUser.revokedAt ||
        new Date(sessionWithUser.expiresAt).getTime() <= Date.now()
      ) {
        return sendError(c, new DomainError('UNAUTHORIZED', '登录会话已过期或已被注销'));
      }

      if (sessionWithUser.user.status !== 'ACTIVE') {
        return sendError(c, new DomainError('UNAUTHORIZED', '当前账号已被禁用'));
      }

      if (!opts?.allowMustChangePwd && sessionWithUser.user.mustChangePwd) {
        return sendError(
          c,
          new DomainError(
            'MUST_CHANGE_PASSWORD',
            '首次登录或重置密码后，请先修改密码后再访问业务功能',
          ),
        );
      }

      c.set('currentUser', sessionWithUser.user);
      c.set('sessionId', sessionWithUser.sessionId);
      await next();
    } catch (err) {
      return sendError(c, err);
    }
  };
}

/** 按能力放行（能力与角色的对应见 packages/domain/src/common/permissions.ts）。 */
export function requireCapability(capability: GateCapability): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('currentUser');
    if (!user) {
      return sendError(c, new DomainError('UNAUTHORIZED', '未登录'));
    }
    if (!can(user, capability)) {
      return sendError(c, new DomainError('FORBIDDEN_ROLE', '当前账号缺少执行此操作的平台权限'));
    }
    await next();
  };
}

function resolveCookieSecurity(c: AppContext): boolean {
  const env = readEnv();
  const fwdProto = env.TRUST_PROXY_HOPS > 0 ? c.req.header('x-forwarded-proto') : undefined;
  return fwdProto === 'https' || c.req.url.startsWith('https://') || env.COOKIE_SECURE;
}

export function setSessionCookie(c: AppContext, rawToken: string): void {
  const isHttps = resolveCookieSecurity(c);
  // SameSite=Lax：跨站发起的修改请求不带 Cookie（DOC-02 §4 第 1 点）；嵌入场景走内存 Bearer 通道。
  setCookie(c, SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'Lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60,
  });
}

export function clearSessionCookie(c: AppContext): void {
  const isHttps = resolveCookieSecurity(c);
  deleteCookie(c, SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'Lax',
    path: '/',
  });
}
