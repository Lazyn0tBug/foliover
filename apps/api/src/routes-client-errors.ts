import type { Hono } from 'hono';
import { Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createLogThrottle } from '../../../packages/infrastructure/src/logger.ts';
import type { AppEnv } from './http/context.ts';
import { requestLog, sendError } from './http/responses.ts';
import { parseJsonBody } from './http/request.ts';
import { getClientIp } from './http/trace.ts';
import { resolveOptionalUser } from './http/session.ts';
import { createRateLimiter } from './rate-limit.ts';

/** 同一来源每分钟最多收 30 条前端错误回报，超出的直接丢弃（只记一条限流告警）。 */
export const CLIENT_ERROR_RATE_LIMIT = { windowMs: 60_000, max: 30 } as const;

/**
 * 前端错误回报：浏览器里未捕获的异常、页面渲染崩溃，写进服务端日志。
 * - 不要求登录（登录页本身也可能出错），有会话时补上用户编号；
 * - 前端把错误编号放在 X-Trace-Id 里发来，所以日志里的 traceId 就是用户在界面上看到的编号；
 * - 无论记没记，都回 204，前端不需要处理结果。
 */
export function registerClientErrorRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const limiter = createRateLimiter(CLIENT_ERROR_RATE_LIMIT);
  const limitLogThrottle = createLogThrottle(CLIENT_ERROR_RATE_LIMIT.windowMs);

  app.post('/client-errors', async (c) => {
    try {
      const ip = getClientIp(c);
      if (!limiter.allow(ip ?? 'unknown')) {
        const gate = limitLogThrottle(ip ?? 'unknown');
        if (gate.emit) {
          requestLog(c).warn('client.error_rate_limited', {
            ip,
            suppressedSinceLast: gate.suppressed,
          });
        }
        return c.body(null, 204);
      }

      const report = await parseJsonBody(c, Req.clientError);
      const user = await resolveOptionalUser(c, repos);
      const fields = {
        ...report,
        userId: user?.id ?? null,
        ip,
        userAgent: c.req.header('user-agent')?.slice(0, 200) ?? null,
      };
      // 渲染崩溃意味着用户看到的是出错页面，需要人看；其他未捕获异常可能只影响一个操作
      if (report.kind === 'render') requestLog(c).error('client.render_failed', fields);
      else requestLog(c).warn('client.error', fields);
      return c.body(null, 204);
    } catch (err) {
      return sendError(c, err);
    }
  });
}
