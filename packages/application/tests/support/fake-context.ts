/**
 * 用例单元测试的假上下文：只按端口给出测试用到的仓储方法，不连数据库、不经 HTTP。
 *
 * - 没有给出的仓储或方法一被调用就抛错（写明是哪个方法），用例多调了一个方法时测试会直接失败，
 *   而不是拿到 undefined 后在别处出错；
 * - runInTx 直接把同一套假仓储交给回调（假仓储没有回滚，要测「出错后不写库」就看写入记录是否为空）；
 * - 审计与通知默认记到 recorded 里，测试按需检查。
 *
 * 用法：
 *   const { ctx, recorded } = fakeUseCaseContext({
 *     actor: fakeUser({ id: 'pmo', isBizAdmin: true }),
 *     repos: { reviews: { findReviewById: async () => review } },
 *   });
 */
import type { UseCaseContext } from '../../src/context.ts';
import type { UserRecord } from '../../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import { DomainError, type ErrorCode } from '../../../domain/src/common/errors.ts';
import { expect } from 'bun:test';

/** 测试只需给出用到的仓储方法。 */
export type PartialRepos = {
  [K in keyof RepositoryBundle]?: Partial<RepositoryBundle[K]>;
};

export interface Recorded {
  audits: Array<Record<string, any>>;
  notifications: Array<Record<string, any>>;
  /** 进入 runInTx 的次数。 */
  transactions: number;
}

const FIXED_TIME = '2026-12-01T00:00:00.000Z';

/** 一个人员记录，未给出的字段取普通在职专家的默认值。 */
export function fakeUser(patch: Partial<UserRecord> & { id: string }): UserRecord {
  return {
    username: patch.id,
    displayName: patch.id,
    deptCode: 'DEPT_RD',
    industryCode: 'IND_MFG',
    isExpert: false,
    accountKind: 'PERSON',
    isLeader: false,
    isBizAdmin: false,
    status: 'ACTIVE',
    failedLoginAttempts: 0,
    mustChangePwd: false,
    createdAt: FIXED_TIME,
    ...patch,
  };
}

function strictRepo(name: string, impl: Record<string, unknown>): unknown {
  return new Proxy(impl, {
    get(target, prop) {
      if (typeof prop !== 'string') return Reflect.get(target, prop);
      if (prop in target) return target[prop];
      if (prop === 'then') return undefined;
      throw new Error(`假仓储没有给出 ${name}.${prop}，请在测试里补上（用例多调用了一个仓储方法）`);
    },
  });
}

export function fakeUseCaseContext(options: { actor: UserRecord; repos?: PartialRepos }): {
  ctx: UseCaseContext;
  recorded: Recorded;
} {
  const recorded: Recorded = { audits: [], notifications: [], transactions: 0 };
  const given = options.repos ?? {};
  const defaults: PartialRepos = {
    audit: {
      recordAuditLog: async (entry) => {
        recorded.audits.push(entry as Record<string, any>);
        return recorded.audits.length;
      },
    },
    notifications: {
      insertNotification: async (n) => {
        recorded.notifications.push(n as Record<string, any>);
      },
    },
  };
  const bundle: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(defaults), ...Object.keys(given)])) {
    const k = key as keyof RepositoryBundle;
    bundle[key] = strictRepo(key, { ...defaults[k], ...given[k] });
  }
  const repos = strictRepo('repos', {
    ...bundle,
    runInTx: async <T>(fn: (tx: RepositoryBundle) => Promise<T>) => {
      recorded.transactions += 1;
      return fn(repos as RepositoryBundle);
    },
  }) as UseCaseContext['repos'];

  const ctx: UseCaseContext = {
    repos,
    services: strictRepo('services', { sessionTtlDays: 7 }) as UseCaseContext['services'],
    actor: options.actor,
    traceId: 'trace-test',
    clientIp: null,
    log: { info: () => {}, warn: () => {}, error: () => {} },
  };
  return { ctx, recorded };
}

/** 断言用例抛出指定错误码的 DomainError，返回该错误供进一步检查。 */
export async function expectDomainError(promise: Promise<unknown>, code: ErrorCode) {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe(code);
  return err as DomainError;
}
