import { DomainError } from '../../domain/src/common/errors.ts';
import { PASSWORD_MIN_LENGTH } from '../../domain/src/common/password.ts';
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
    newPassword.length < PASSWORD_MIN_LENGTH
  ) {
    throw new DomainError('VALIDATION_ERROR', `新密码长度至少 ${PASSWORD_MIN_LENGTH} 位`);
  }

  const currentHash = await repos.auth.findUserPasswordHash(user.id);
  if (!currentHash || !(await services.verifyPassword(oldPassword, currentHash))) {
    // 原密码不对是填错了，不是会话失效：回 400 而不是 401。前端把 401 当作登录失效、
    // 直接切回登录页，回 401 会让用户在改密码页输错一次就被登出。
    throw new DomainError('VALIDATION_ERROR', '原密码不正确');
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
