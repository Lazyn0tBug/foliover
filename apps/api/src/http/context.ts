/**
 * 接口层的 Hono 上下文类型：每个请求挂在 c 上的变量（追踪号、当前用户、会话、客户端 IP、请求日志器、错误码）。
 */
import type { Context } from 'hono';
import type { UserRecord } from '../../../../packages/domain/src/common/types.ts';
import type { EventLogger } from '../../../../packages/infrastructure/src/logger.ts';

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
