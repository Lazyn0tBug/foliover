import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import {
  DEFAULT_MAX_ROUNDS_LIMIT,
  nextReviewModelCode,
  normalizeMaxRoundsLimit,
  normalizeReviewModel,
  type ReviewModel,
  type ReviewModelFields,
} from '../../domain/src/review/review-models.ts';
import type { QueryInput, ReqBody, UseCaseContext } from './context.ts';

/**
 * 评审模型的维护（DOC-02 §8.1 editReviewModel）。修改只影响之后选用它的评审；
 * 评审模型只停用、不删除，编码由系统写入。
 */
export async function listReviewModels(
  ctx: UseCaseContext,
  input: { query: QueryInput<'includeInactive'> },
) {
  const reviewModels = await ctx.repos.reviewModels.listReviewModels(
    input.query.includeInactive === true,
  );
  return { reviewModels };
}

/** 最多次数的上限：系统参数 review.maxRoundsLimit，缺省 10。 */
async function maxRoundsLimit(ctx: UseCaseContext): Promise<number> {
  return normalizeMaxRoundsLimit(
    await ctx.repos.systemConfig.getConfigValue<unknown>(
      'review.maxRoundsLimit',
      DEFAULT_MAX_ROUNDS_LIMIT,
    ),
  );
}

function fieldsOf(m: ReviewModel): ReviewModelFields {
  const { id: _id, code: _code, createdAt: _c, updatedAt: _u, ...fields } = m;
  return fields;
}

export async function createReviewModel(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createReviewModel'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const fields = normalizeReviewModel(input.body, undefined, await maxRoundsLimit(ctx));
  const id = crypto.randomUUID();

  await repos.runInTx(async (tx) => {
    const code = nextReviewModelCode(await tx.reviewModels.listReviewModelCodes());
    await tx.reviewModels.createReviewModel({ id, code, actorId: actor.id, ...fields });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'REVIEW_MODEL_CREATED',
      targetType: 'REVIEW_MODEL',
      targetId: id,
      diffSnapshot: { code, ...fields },
      clientIp,
    });
  });

  return (await repos.reviewModels.findReviewModelById(id))!;
}

/** 修改评审模型：只覆盖提交了的项，再按整体校验。 */
export async function updateReviewModel(
  ctx: UseCaseContext,
  input: { reviewModelId: string; body: ReqBody<'updateReviewModel'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const id = String(input.reviewModelId);
  const existing = await repos.reviewModels.findReviewModelById(id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '评审模型不存在');
  }
  const before = fieldsOf(existing);
  const after = normalizeReviewModel(input.body, before, await maxRoundsLimit(ctx));

  await repos.runInTx(async (tx) => {
    await tx.reviewModels.updateReviewModel(id, after, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'REVIEW_MODEL_UPDATED',
      targetType: 'REVIEW_MODEL',
      targetId: id,
      diffSnapshot: { code: existing.code, before, after },
      clientIp,
    });
  });

  return (await repos.reviewModels.findReviewModelById(id))!;
}
