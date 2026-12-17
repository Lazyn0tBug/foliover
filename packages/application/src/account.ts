import { DomainError } from '../../domain/src/common/errors.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';

export async function getCurrentUser(ctx: UseCaseContext) {
  const { repos, actor } = ctx;
  const user = actor;
  const unreadCount = await repos.notifications.countUnreadNotifications(user.id);
  return { user, unreadCount };
}

export async function changePassword(
  ctx: UseCaseContext,
  input: { body: ReqBody<'changePassword'> },
) {
  const { repos, services, actor } = ctx;
  const user = actor;
  const { oldPassword, newPassword } = input.body;
  if (
    typeof oldPassword !== 'string' ||
    typeof newPassword !== 'string' ||
    newPassword.length < 8
  ) {
    throw new DomainError('VALIDATION_ERROR', '新密码长度至少 8 位');
  }

  const currentHash = await repos.auth.findUserPasswordHash(user.id);
  if (!currentHash || !(await services.verifyPassword(oldPassword, currentHash))) {
    throw new DomainError('UNAUTHORIZED', '原密码校验失败');
  }

  const nextHash = await services.hashPassword(newPassword);
  // 改密码后其他设备上的登录一律失效，只保留当前会话（与禁用、重置密码一致）。
  await repos.runInTx(async (tx) => {
    await tx.auth.updatePasswordAndClearMustChange(user.id, nextHash);
    await tx.auth.revokeActiveSessionsForUser(user.id, ctx.sessionId);
  });

  return { changed: true };
}

export async function listDictItems(
  ctx: UseCaseContext,
  input: { dictType: string; query: QueryInput<'includeInactive'> },
) {
  const { repos } = ctx;
  const dictType = String(input.dictType).toUpperCase();
  const q = input.query;
  const includeInactive = q.includeInactive === true;
  const items = await repos.systemConfig.listDicts(dictType, includeInactive);
  return items;
}
