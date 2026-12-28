import { describe, expect, test } from 'bun:test';
import type { UseCaseContext } from '../src/context.ts';
import { markNotificationRead } from '../src/inbox.ts';
import { DomainError } from '../../domain/src/common/errors.ts';

// 用例层不依赖 HTTP 与数据库：只需按端口给出假的仓储即可单测。
function ctxWith(notifications: Record<string, unknown>, actorId = 'u1'): UseCaseContext {
  return {
    repos: { notifications } as unknown as UseCaseContext['repos'],
    services: {} as UseCaseContext['services'],
    actor: { id: actorId, accountKind: 'PERSON' } as UseCaseContext['actor'],
    traceId: 't-1',
    clientIp: null,
    log: { info: () => {}, warn: () => {}, error: () => {} },
  };
}

describe('application use cases', () => {
  test('markNotificationRead marks the reader’s own notification', async () => {
    const marked: string[] = [];
    const ctx = ctxWith({
      findNotificationRecipient: async () => 'u1',
      markNotificationRead: async (id: string) => {
        marked.push(id);
      },
    });
    expect(await markNotificationRead(ctx, { id: 'n-1' })).toEqual({ read: true });
    expect(marked).toEqual(['n-1']);
  });

  test('markNotificationRead hides another user’s notification as NOT_FOUND', async () => {
    const ctx = ctxWith({
      findNotificationRecipient: async () => 'someone-else',
      markNotificationRead: async () => {
        throw new Error('must not be called');
      },
    });
    const err = await markNotificationRead(ctx, { id: 'n-2' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('NOT_FOUND');
  });
});
