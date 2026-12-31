/**
 * 用例层（DOC-04 Application）的调用上下文。
 * 接口层（apps/api）负责鉴权、解析请求，再把当前用户、追踪号与依赖交给用例；
 * 用例只编排领域规则、事务、审计与通知，不接触 HTTP 与数据库驱动。
 */
import type { z } from 'zod';
import type { Query, Req } from '../../contracts/src/requests.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type {
  BasePorts,
  CapabilityPorts,
  CheckPorts,
  DashboardReadPorts,
  NotificationPorts,
  RepositoryBundle,
  RepositoryContext,
  ReviewPorts,
  SchedulerPorts,
  ScopedRepositoryContext,
} from '../../domain/src/ports/repository-context.ts';
import type { PlatformServices, UseCaseLog } from '../../domain/src/ports/services.ts';

/** 不需要登录的用例（如登录本身）使用的上下文：没有当前用户。 */
export interface AnonymousUseCaseContext {
  repos: RepositoryContext;
  services: PlatformServices;
  traceId: string;
  clientIp: string | null;
  /** 结构化日志（接口层传入带 traceId 的请求日志器）。 */
  log: UseCaseLog;
}

export interface UseCaseContext extends AnonymousUseCaseContext {
  actor: UserRecord;
  /** 当前登录会话（改密码时保留它、吊销其他会话）。 */
  sessionId?: string;
}

/** 按应用域收窄仓储端口的用例上下文；完整 UseCaseContext 可直接传入。 */
export interface ScopedUseCaseContext<P extends Partial<RepositoryBundle>> extends Omit<
  UseCaseContext,
  'repos'
> {
  repos: ScopedRepositoryContext<P>;
}

/** ① 底座用例上下文 */
export type BaseUseCaseContext = ScopedUseCaseContext<BasePorts>;
/** ② 调度引擎用例上下文 */
export type SchedulerUseCaseContext = ScopedUseCaseContext<BasePorts & SchedulerPorts>;
/** ② 评审执行器用例上下文 */
export type ReviewUseCaseContext = ScopedUseCaseContext<BasePorts & SchedulerPorts & ReviewPorts>;
/** ② 检查执行器用例上下文 */
export type CheckUseCaseContext = ScopedUseCaseContext<BasePorts & SchedulerPorts & CheckPorts>;
/** ③ 能力资产库用例上下文（允许只读感知项目进展） */
export type CapabilityUseCaseContext = ScopedUseCaseContext<
  BasePorts & CapabilityPorts & Pick<SchedulerPorts, 'taskConclusions'>
>;
/** ④ 通知服务用例上下文 */
export type NotificationUseCaseContext = ScopedUseCaseContext<BasePorts & NotificationPorts>;
/** ⑤ 看板只读用例上下文 */
export type DashboardUseCaseContext = ScopedUseCaseContext<
  BasePorts & DashboardReadPorts & Pick<ReviewPorts, 'reviews' | 'activities' | 'executions'>
>;

export type ReqBody<K extends keyof typeof Req> = z.output<(typeof Req)[K]>;
export type QueryInput<K extends keyof typeof Query> = z.output<(typeof Query)[K]>;
