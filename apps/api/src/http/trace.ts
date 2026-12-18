/**
 * 请求追踪：客户端 IP 的判定（按 TRUST_PROXY_HOPS 读转发头）、追踪号的接收与生成，
 * 以及每个请求结束时记一条 http.request 访问日志的 traceMiddleware。
 */
import crypto from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { log as rootLog } from '../../../../packages/infrastructure/src/logger.ts';
import { readEnv } from '../../../../packages/infrastructure/src/env.ts';
import type { AppContext, AppEnv } from './context.ts';
import { requestFields, requestLog } from './responses.ts';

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
 * 长任务（评分模型助手、Excel 导入、看板分析、手动备份）在请求之外执行，耗时与失败由任务自己记日志（long_job.*）。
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
