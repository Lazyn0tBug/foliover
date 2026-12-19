import { DomainError } from '../../domain/src/common/errors.ts';
import { isScoreBlind } from '../../domain/src/common/permissions.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';

export async function listExperts(
  ctx: UseCaseContext,
  input: { query: QueryInput<'listExperts'> },
) {
  const { repos } = ctx;
  const q = input.query;
  const includeNonExperts = q.includeNonExperts === true;
  const industryCode = q.industryCode;
  const keyword = q.keyword;
  return repos.users.listExperts({
    includeNonExperts,
    industryCode: industryCode || undefined,
    keyword: keyword || undefined,
  });
}

export async function setExpertProfile(
  ctx: UseCaseContext,
  input: { userId: string; body: ReqBody<'setExpert'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const userId = String(input.userId);
  const { isExpert } = input.body;
  if (typeof isExpert !== 'boolean') {
    throw new DomainError('VALIDATION_ERROR', '缺少布尔字段 isExpert');
  }
  const target = await repos.users.findUserById(userId);
  if (!target) {
    throw new DomainError('NOT_FOUND', '未找到指定用户');
  }
  if (isExpert && isScoreBlind(target)) {
    throw new DomainError('VALIDATION_ERROR', '系统管理员实行分数盲视隔离，不能设为评审专家');
  }

  await repos.runInTx(async (tx) => {
    await tx.users.updateExpertStatus(userId, isExpert);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'EXPERT_POOL_CHANGED',
      targetType: 'SYS_USER',
      targetId: userId,
      diffSnapshot: { before: target.isExpert, after: isExpert, username: target.username },
      clientIp: clientIp,
    });
  });

  const updated = await repos.users.findUserById(userId);
  return updated!;
}
