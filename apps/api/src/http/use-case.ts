/**
 * 为用例层组装调用上下文：仓储、平台服务（按仓储缓存一份）、追踪号、客户端 IP、请求日志与当前用户；
 * 以及按键读取系统参数。
 */
import { DomainError } from '../../../../packages/domain/src/common/errors.ts';
import type { RepositoryContext } from '../../../../packages/domain/src/ports/repository-context.ts';
import type { PlatformServices } from '../../../../packages/domain/src/ports/services.ts';
import type {
  AnonymousUseCaseContext,
  UseCaseContext,
} from '../../../../packages/application/src/context.ts';
import { createPlatformServices } from '../platform-services.ts';
import type { AppContext } from './context.ts';
import { requestLog } from './responses.ts';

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
