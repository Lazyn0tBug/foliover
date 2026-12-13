import { validateReviewKinds } from '../../domain/src/activities/review/kinds.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';

/** v6：评审种类词表（默认只含启用的种类）。 */
export async function listReviewKinds(
  ctx: UseCaseContext,
  input: { query: QueryInput<'includeInactive'> },
) {
  const kinds = await ctx.repos.reviewKinds.listReviewKinds(input.query.includeInactive === true);
  const all =
    input.query.includeInactive === true
      ? kinds
      : await ctx.repos.reviewKinds.listReviewKinds(true);
  const revision = all.reduce((acc, k) => Math.max(acc, k.revision ?? 1), 1);
  return { revision, kinds };
}

/**
 * 整表保存评审种类。种类只停用不删除：提交中没有的已有种类会被置为停用，
 * 停用后不能被新评审选用，已有评审不受影响。
 */
export async function replaceReviewKinds(
  ctx: UseCaseContext,
  input: { body: ReqBody<'replaceReviewKinds'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const rawKinds = Array.isArray(input.body.kinds) ? input.body.kinds : [];

  const [stages, published, existing] = await Promise.all([
    repos.stages.listStageDefinitions(true),
    repos.rubrics.listRubrics({ status: 'PUBLISHED', page: 1, pageSize: 1000 }),
    repos.reviewKinds.listReviewKinds(true),
  ]);
  const validated = validateReviewKinds(rawKinds, {
    stageCodes: new Set(stages.map((s) => s.stageCode)),
    activeStageCodes: new Set(stages.filter((s) => s.isActive).map((s) => s.stageCode)),
    publishedRubricIds: new Set(published.items.map((r) => r.id)),
  });
  const nextRevision = existing.reduce((acc, k) => Math.max(acc, k.revision ?? 1), 0) + 1;

  await repos.runInTx(async (tx) => {
    await tx.reviewKinds.replaceReviewKinds({
      kinds: validated,
      nextRevision,
      actorId: actor.id,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'REVIEW_KINDS_UPDATED',
      targetType: 'REVIEW_KIND',
      targetId: 'GLOBAL_REVIEW_KINDS',
      diffSnapshot: {
        revision: nextRevision,
        activeCodes: validated.filter((k) => k.isActive).map((k) => k.kindCode),
      },
      clientIp,
    });
  });

  return { revision: nextRevision, kinds: await repos.reviewKinds.listReviewKinds(true) };
}
