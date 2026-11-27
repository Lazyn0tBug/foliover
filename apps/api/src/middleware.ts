import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DbClient } from '../../../packages/db/src/schema.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { PlatformRole, UserRecord } from '../../../packages/domain/src/common/types.ts';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { hashSessionToken } from '../../../packages/infrastructure/src/security.ts';

export const SESSION_COOKIE_NAME = 'foliover_session';

export interface AuthedRequest extends Request {
  traceId: string;
  currentUser?: UserRecord;
  sessionId?: string;
}

export function sendOk<T>(req: Request, res: Response, data: T, status = 200): void {
  const traceId = (req as AuthedRequest).traceId ?? 'unknown';
  res.status(status).json({
    code: status === 202 ? 'ACCEPTED' : 'OK',
    message: 'success',
    data,
    traceId,
  });
}

export function sendError(req: Request, res: Response, err: unknown): void {
  const traceId = (req as AuthedRequest).traceId ?? 'unknown';
  if (err instanceof DomainError) {
    res.status(err.httpStatus).json({
      code: err.code,
      message: err.message,
      data: err.details ? { details: err.details } : null,
      traceId,
    });
    return;
  }

  const message = err instanceof Error ? err.message : '服务器内部错误';
  logger.error({ traceId, err: message }, 'Unhandled API error');
  res.status(500).json({
    code: 'INTERNAL_ERROR',
    message: '服务处理异常，请稍后重试',
    data: null,
    traceId,
  });
}

export function traceMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header('x-trace-id');
  const traceId = incoming && incoming.trim() ? incoming.trim() : crypto.randomUUID();
  (req as AuthedRequest).traceId = traceId;
  res.setHeader('X-Trace-Id', traceId);

  const start = Date.now();
  res.on('finish', () => {
    if (req.path.startsWith('/api/')) {
      logger.info(
        {
          traceId,
          method: req.method,
          path: req.path,
          statusCode: res.statusCode,
          durationMs: Date.now() - start,
        },
        'api_request',
      );
    }
  });
  next();
}

export function originCsrfGuard(req: Request, res: Response, next: NextFunction): void {
  const mutating = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE';
  if (!mutating || !req.path.startsWith('/api/')) {
    next();
    return;
  }

  const origin = req.header('origin');
  const referer = req.header('referer');
  const expectedHost = (req.header('x-forwarded-host') || req.header('host') || '').split(',')[0].trim();

  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (expectedHost && originHost !== expectedHost) {
        sendError(req, res, new DomainError('FORBIDDEN_ROLE', '请求来源与当前服务主机不一致（Origin CSRF 校验拦截）', 403));
        return;
      }
    } catch {
      sendError(req, res, new DomainError('FORBIDDEN_ROLE', 'Origin 请求头格式无效', 403));
      return;
    }
  } else if (referer) {
    try {
      const refHost = new URL(referer).host;
      if (expectedHost && refHost !== expectedHost) {
        sendError(req, res, new DomainError('FORBIDDEN_ROLE', 'Referer 来源校验未通过', 403));
        return;
      }
    } catch {
      sendError(req, res, new DomainError('FORBIDDEN_ROLE', 'Referer 格式无效', 403));
      return;
    }
  }

  next();
}

export function authSessionMiddleware(db: DbClient, opts?: { allowMustChangePwd?: boolean }) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const authReq = req as AuthedRequest;
    const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const authHeader = req.header('authorization');
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const rawToken = cookieToken || bearerToken;

    if (!rawToken) {
      sendError(req, res, new DomainError('UNAUTHORIZED', '未登录或会话已失效，请重新登录'));
      return;
    }

    const tokenHash = hashSessionToken(rawToken);
    const row = db
      .prepare(
        `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
                u.id, u.username, u.display_name, u.emp_no, u.dept_code, u.industry_code,
                u.is_expert, u.platform_role, u.status, u.failed_login_attempts, u.locked_until,
                u.must_change_pwd, u.last_login_at, u.created_at
         FROM sys_session s
         JOIN sys_user u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as Record<string, any> | undefined;

    if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) {
      sendError(req, res, new DomainError('UNAUTHORIZED', '登录会话已过期或已被注销'));
      return;
    }

    if (row.status !== 'ACTIVE') {
      sendError(req, res, new DomainError('UNAUTHORIZED', '当前账号已被禁用'));
      return;
    }

    const user: UserRecord = {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      empNo: row.emp_no,
      deptCode: row.dept_code,
      industryCode: row.industry_code,
      isExpert: Boolean(row.is_expert),
      platformRole: row.platform_role as PlatformRole,
      status: row.status,
      failedLoginAttempts: row.failed_login_attempts,
      lockedUntil: row.locked_until,
      mustChangePwd: Boolean(row.must_change_pwd),
      lastLoginAt: row.last_login_at,
      createdAt: row.created_at,
    };

    if (!opts?.allowMustChangePwd && user.mustChangePwd) {
      sendError(req, res, new DomainError('MUST_CHANGE_PASSWORD', '首次登录或重置密码后，请先修改密码后再访问业务功能'));
      return;
    }

    authReq.currentUser = user;
    authReq.sessionId = row.session_id;
    next();
  };
}

export function requirePlatformRole(...roles: PlatformRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as AuthedRequest).currentUser;
    if (!user) {
      sendError(req, res, new DomainError('UNAUTHORIZED', '未登录'));
      return;
    }
    if (!roles.includes(user.platformRole)) {
      sendError(req, res, new DomainError('FORBIDDEN_ROLE', '当前账号缺少执行此操作的平台权限'));
      return;
    }
    next();
  };
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const isHttps = req.secure || req.header('x-forwarded-proto') === 'https' || process.env.COOKIE_SECURE === 'true';
  if (isHttps) {
    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  } else {
    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.header('x-forwarded-proto') === 'https' || process.env.COOKIE_SECURE === 'true';
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    path: '/',
  });
}

export function getSysConfigValue<T>(db: DbClient, key: string, fallback: T): T {
  const row = db.prepare(`SELECT config_value FROM sys_config WHERE config_key = ?`).get(key) as
    | { config_value: string }
    | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.config_value) as T;
  } catch {
    return fallback;
  }
}
