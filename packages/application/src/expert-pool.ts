import { DomainError } from '../../domain/src/common/errors.ts';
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
  const items = repos.admin.listExperts
    ? await repos.admin.listExperts({
        includeNonExperts,
        industryCode: industryCode || undefined,
        keyword: keyword || undefined,
      })
    : [];
  return items;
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
  const target = await repos.admin.findUserById(userId);
  if (!target) {
    throw new DomainError('NOT_FOUND', '未找到指定用户');
  }

  await repos.runInTx(async (tx) => {
    if (tx.admin.updateExpertStatus) {
      await tx.admin.updateExpertStatus(userId, isExpert);
    }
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

  const updated = await repos.admin.findUserById(userId);
  return updated!;
}
