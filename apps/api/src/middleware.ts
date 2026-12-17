import crypto from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { matchedRoutes } from 'hono/route';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { UserRecord } from '../../../packages/domain/src/common/types.ts';
import { can, type GateCapability } from '../../../packages/domain/src/common/permissions.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { log as rootLog, type EventLogger } from '../../../packages/infrastructure/src/logger.ts';
import { hashSessionToken } from '../../../packages/infrastructure/src/security.ts';
import { readEnv } from '../../../packages/infrastructure/src/env.ts';
import type {
  AnonymousUseCaseContext,
  UseCaseContext,
} from '../../../packages/application/src/context.ts';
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
  /** 本请求的日志器，已带上 traceId。 */
  log: EventLogger;
  /** 本请求失败时的错误码（写进请求日志）。 */
  errorCode?: string;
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
function requestFields(c: AppContext): Record<string, unknown> {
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

/** Bun.serve 把伺服器对象作为 fetch 的第二个参数传进来，Hono 放在 c.env；测试里的 app.request 没有它。 */
function peerAddress(c: AppContext): string | null {
  const server = c.env as { requestIP?: (req: Request) => { address: string } | null } | undefined;
  if (typeof server?.requestIP !== 'function') return null;
  return server.requestIP(c.req.raw)?.address ?? null;
}

/**
 * 客户端 IP（审计记录与前端错误回报的限流用）。
 * - TRUST_PROXY_HOPS = 0：不读任何转发头，直接用连接的对端地址；
 * - TRUST_PROXY_HOPS = N：X-Forwarded-For 链上每层代理都往右追加一个地址，
 *   所以从右往左数第 N 个才是最外层代理看到的客户端；更左边的值是客户端自己填的，不采用。
 *   链比 N 短时取最左边的值（代理层数配多了）；没有 X-Forwarded-For 时退回 X-Real-IP，再退回对端地址。
 */
export function getClientIp(c: AppContext): string | null {
  const peer = peerAddress(c);
  const hops = readEnv().TRUST_PROXY_HOPS;
  if (hops === 0) return peer;

  const chain = (c.req.header('x-forwarded-for') ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (chain.length > 0) return chain[Math.max(0, chain.length - hops)] ?? null;
  return c.req.header('x-real-ip')?.trim() || peer;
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

  const tooLarge = () =>
    new DomainError(
      'PAYLOAD_TOO_LARGE',
      `上传文件超出大小限制（${Math.floor(maxBytes / (1024 * 1024))} MB）`,
    );
  if (pickedFile.size > maxBytes) throw tooLarge();

  const buffer = Buffer.from(await pickedFile.arrayBuffer());
  if (buffer.length > maxBytes) throw tooLarge();

  return { file: pickedFile, buffer, fields };
}

/** 调用方带来的追踪号只接受 8~64 位字母、数字、点、下划线、连字符，其余一律重新生成（防日志注入）。 */
const TRACE_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;

export function acceptTraceId(incoming: string | undefined): string {
  const value = incoming?.trim();
  return value && TRACE_ID_PATTERN.test(value) ? value : crypto.randomUUID();
}

/**
 * 每个请求：确定追踪号、建立带 traceId 的日志器；结束时记一条 http.request
 * （方法、接口模板、状态码、耗时、用户、IP、错误码）。它是访问记录，一律记 info；
 * 出错的原因另由 sendError 记一条 warn / error，所以一次失败只算一条告警，不会重复计数。
 * 流式接口（SSE）的耗时只到开始推送为止，推送中的失败另由 reportStreamError 记录。
 */
export const traceMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const traceId = acceptTraceId(c.req.header('x-trace-id'));
  c.set('traceId', traceId);
  c.set('clientIp', getClientIp(c));
  c.set('log', rootLog.child({ traceId }));
  c.header('X-Trace-Id', traceId);

  const start = Date.now();
  await next();
  c.res.headers.set('X-Trace-Id', traceId);

  if (c.req.path.startsWith('/api/')) {
    const status = c.res.status;
    const fields = {
      ...requestFields(c),
      status,
      durationMs: Date.now() - start,
      code: c.get('errorCode') ?? null,
    };
    requestLog(c).info('http.request', fields);
  }
};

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
  return repos.systemConfig.getConfigValue(key, fallback);
}

const servicesByRepos = new WeakMap<RepositoryContext, PlatformServices>();

function platformServicesFor(repos: RepositoryContext): PlatformServices {
  let services = servicesByRepos.get(repos);
  if (!services) {
    services = createPlatformServices(repos);
    servicesByRepos.set(repos, services);
  }
  return services;
}

/** 为不需要登录的用例（如登录）组装调用上下文：追踪号、客户端 IP、请求日志与依赖。 */
export function anonymousUseCaseContext(
  c: AppContext,
  repos: RepositoryContext,
): AnonymousUseCaseContext {
  return {
    repos,
    services: platformServicesFor(repos),
    traceId: c.get('traceId'),
    clientIp: c.get('clientIp'),
    log: requestLog(c),
  };
}

/** 为用例层组装调用上下文：当前用户、追踪号、客户端 IP 与依赖（仓储、平台服务）。 */
export function useCaseContext(c: AppContext, repos: RepositoryContext): UseCaseContext {
  const actor = c.get('currentUser');
  if (!actor) {
    throw new DomainError('UNAUTHORIZED', '未登录或会话已失效');
  }
  return {
    ...anonymousUseCaseContext(c, repos),
    actor,
    sessionId: c.get('sessionId'),
  };
}
