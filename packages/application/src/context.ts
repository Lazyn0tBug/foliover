/**
 * 用例层（DOC-02 Application）的调用上下文。
 * 接口层（apps/api）负责鉴权、解析请求，再把当前用户、追踪号与依赖交给用例；
 * 用例只编排领域规则、事务、审计与通知，不接触 HTTP 与数据库驱动。
 */
import type { z } from 'zod';
import type { Query, Req } from '../../contracts/src/requests.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import type { PlatformServices } from '../../domain/src/ports/services.ts';

export interface UseCaseContext {
  repos: RepositoryContext;
  services: PlatformServices;
  actor: UserRecord;
  traceId: string;
  clientIp: string | null;
  /** 当前登录会话（改密码时保留它、吊销其他会话）。 */
  sessionId?: string;
}

export type ReqBody<K extends keyof typeof Req> = z.output<(typeof Req)[K]>;
export type QueryInput<K extends keyof typeof Query> = z.output<(typeof Query)[K]>;
