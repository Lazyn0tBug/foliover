import crypto from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { PlatformRole, UserRecord } from '../../../packages/domain/src/common/types.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { hashSessionToken } from '../../../packages/infrastructure/src/security.ts';
import { readEnv } from '../../../packages/infrastructure/src/env.ts';
import type { UseCaseContext } from '../../../packages/application/src/context.ts';
import type { PlatformServices } from '../../../packages/domain/src/ports/services.ts';
import { createPlatformServices } from './platform-services.ts';
import { PathId, PathText } from '../../../packages/contracts/src/requests.ts';
import { errorMessage } from '../../../packages/domain/src/common/errors.ts';

export const SESSION_COOKIE_NAME = 'foliover_session';

export interface AppVariables {
  traceId: string;
  currentUser?: UserRecord;
  sessionId?: string;
  clientIp: string | null;
}

export interface AppEnv {
  Variables: AppVariables;
}

export type AppContext = Context<AppEnv>;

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

export function sendError(c: AppContext, err: unknown): Response {
  const traceId = c.get('traceId') ?? 'unknown';
  if (err instanceof DomainError) {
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

  const message = errorMessage(err, '服务器内部错误');
  logger.error({ traceId, err: message }, 'Unhandled API error');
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

function toValidationError(error: z.ZodError, where: string): DomainError {
  const issues = error.issues.map((i) => ({
    path: i.path.map(String).join('.') || where,
    message: i.message,
  }));
  const first = issues[0];
  const message = first
    ? first.path === where
      ? first.message
      : `${first.path}：${first.message}`
    : '请求参数无效';
  return new DomainError('VALIDATION_ERROR', message, 400, { issues });
}

/** 讀取 JSON 請求體並用 zod 檢查；空請求體視為 {}，不合法時回 400。 */
export async function parseJsonBody<S extends z.ZodType>(
  c: AppContext,
  schema: S,
): Promise<z.output<S>> {
  const raw = await c.req.text();
  let data: unknown = {};
  if (raw && raw.trim()) {
    try {
      data = JSON.parse(raw);
    } catch {
      throw new DomainError('VALIDATION_ERROR', '请求体 JSON 格式无效');
    }
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    throw toValidationError(result.error, 'body');
  }
  return result.data;
}

/** 用 zod 檢查上傳表單中的文字欄位。 */
export function parseFormFields<S extends z.ZodType>(
  fields: Record<string, string>,
  schema: S,
): z.output<S> {
  const result = schema.safeParse(fields);
  if (!result.success) {
    throw toValidationError(result.error, 'form');
  }
  return result.data;
}

/** 用 zod 檢查查詢參數，並把字串轉成實際型別。 */
export function parseQuery<S extends z.ZodType>(c: AppContext, schema: S): z.output<S> {
  const result = schema.safeParse(c.req.query());
  if (!result.success) {
    throw toValidationError(result.error, 'query');
  }
  return result.data;
}

/**
 * 读取路径上的编号并用 zod 检查。系统里的编号都是 UUID，格式不对的编号当作“不存在”回 404，
 * 与查不到记录时一致，也避免 PostgreSQL 的 uuid 列报错。
 */
export function pathId(c: AppContext, name: keyof typeof PathId): string {
  const result = PathId[name].schema.safeParse(c.req.param(name));
  if (!result.success) {
    throw new DomainError('NOT_FOUND', `${PathId[name].label}不存在`, 404);
  }
  return result.data;
}

/** 读取路径上的编码（字典类型、配置键等非编号参数）并用 zod 检查，不合法回 400。 */
export function pathText(c: AppContext, name: keyof typeof PathText): string {
  const result = PathText[name].safeParse(c.req.param(name));
  if (!result.success) throw toValidationError(result.error, name);
  return result.data;
}

export function getClientIp(c: AppContext): string | null {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return c.req.header('x-real-ip')?.trim() || null;
}

export async function readUploadedFile(
  c: AppContext,
  maxBytes: number,
): Promise<{ file: File | null; buffer: Buffer | null; fields: Record<string, string> }> {
  const body = await c.req.parseBody();
  const fields: Record<string, string> = {};
  let pickedFile: File | null = null;

  for (const [k, v] of Object.entries(body)) {
    if (typeof v === 'string') {
      fields[k] = v;
    } else if (
      v &&
      typeof v === 'object' &&
      'arrayBuffer' in v &&
      typeof v.arrayBuffer === 'function'
    ) {
      if (k === 'file' || !pickedFile) {
        pickedFile = v as File;
      }
    }
  }

  if (!pickedFile) {
    return { file: null, buffer: null, fields };
  }

  if (pickedFile.size > maxBytes) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `上传文件超出最大体积限制 (${Math.round(maxBytes / (1024 * 1024))} MB)`,
    );
  }

  const buffer = Buffer.from(await pickedFile.arrayBuffer());
  if (buffer.length > maxBytes) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `上传文件超出最大体积限制 (${Math.round(maxBytes / (1024 * 1024))} MB)`,
    );
  }

  return { file: pickedFile, buffer, fields };
}

export const traceMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const incoming = c.req.header('x-trace-id');
  const traceId = incoming && incoming.trim() ? incoming.trim() : crypto.randomUUID();
  c.set('traceId', traceId);
  c.set('clientIp', getClientIp(c));
  c.header('X-Trace-Id', traceId);

  const start = Date.now();
  await next();
  c.res.headers.set('X-Trace-Id', traceId);

  if (c.req.path.startsWith('/api/')) {
    logger.info(
      {
        traceId,
        method: c.req.method,
        path: c.req.path,
        statusCode: c.res.status,
        durationMs: Date.now() - start,
      },
      'api_request',
    );
  }
};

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
  const expectedHost = (c.req.header('x-forwarded-host') || c.req.header('host') || '')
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

export function authSessionMiddleware(
  repos: RepositoryContext,
  opts?: { allowMustChangePwd?: boolean },
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    try {
      const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
      const authHeader = c.req.header('authorization');
      const bearerToken = authHeader?.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : undefined;
      const rawToken = cookieToken || bearerToken;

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

export function requirePlatformRole(...roles: PlatformRole[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('currentUser');
    if (!user) {
      return sendError(c, new DomainError('UNAUTHORIZED', '未登录'));
    }
    if (!roles.includes(user.platformRole)) {
      return sendError(c, new DomainError('FORBIDDEN_ROLE', '当前账号缺少执行此操作的平台权限'));
    }
    await next();
  };
}

function resolveCookieSecurity(c: AppContext): boolean {
  const fwdProto = c.req.header('x-forwarded-proto');
  return fwdProto === 'https' || c.req.url.startsWith('https://') || readEnv().COOKIE_SECURE;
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

export async function getSysConfigValue<T>(
  repos: RepositoryContext,
  key: string,
  fallback: T,
): Promise<T> {
  return repos.admin.getConfigValue(key, fallback);
}

const servicesByRepos = new WeakMap<RepositoryContext, PlatformServices>();

/** 为用例层组装调用上下文：当前用户、追踪号、客户端 IP 与依赖（仓储、平台服务）。 */
export function useCaseContext(c: AppContext, repos: RepositoryContext): UseCaseContext {
  const actor = c.get('currentUser');
  if (!actor) {
    throw new DomainError('UNAUTHORIZED', '未登录或会话已失效');
  }
  let services = servicesByRepos.get(repos);
  if (!services) {
    services = createPlatformServices(repos);
    servicesByRepos.set(repos, services);
  }
  return {
    repos,
    services,
    actor,
    traceId: c.get('traceId'),
    clientIp: c.get('clientIp'),
    sessionId: c.get('sessionId'),
  };
}
