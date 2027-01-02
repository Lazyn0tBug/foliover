/**
 * 评审的修改（DOC-02 §4.2、§8.2）。评审不单独新建：一个评审任务对应一个评审，评审任务建立时评审同时建立，
 * 评审的范围就是任务里没有移出的项目，废弃评审任务时评审一并删除（见 task-reviews.ts）。
 * 评分模型只在评审层设置，评审内所有评审项共用；可以改选初始基线或已冻结的评审基线（即派生自那次评审），
 * 所选内容复制为本评审的临时基线。评审选用评审模型，评审上不另改规则。
 * 改名、改选评审模型与评分模型同步回评审任务；开评后评审模型与评分模型都不能再改。
 */
import { assertReviewNotClosed, normalizeReviewTitle } from '../../../domain/src/review/reviews.ts';
import type { RubricBaseline } from '../../../domain/src/review/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import { validateMaterialRefs } from '../../../domain/src/research/actions.ts';
import type { MaterialRef } from '../../../domain/src/research/types.ts';
import { assertBaselineSelectable } from '../../../domain/src/review/rubric-model.ts';
import type { ReqBody, UseCaseContext } from '../context.ts';
import { renameReview, reselectReviewRubric } from '../task-reviews.ts';
import { loadReview } from '../review-shared.ts';
import { getReview } from './queries.ts';
import { requireSelectableReviewModel } from '../review-rule.ts';
import { assertReviewBizAdminNoConflict } from '../role-conflicts.ts';
import { assertReviewModelChangeable } from '../../../domain/src/review/review-rules.ts';
import { emitWorkflowFact } from '../workflow-fact.ts';

/** 选用基线：初始基线，或已冻结的评审基线（临时基线不能选）。 */
async function loadSelectableBaseline(repos: RepositoryBundle, baselineId: string) {
  const baseline = await repos.rubrics.findBaselineById(baselineId);
  if (!baseline) throw new DomainError('NOT_FOUND', '指定的评分模型基线不存在');
  assertBaselineSelectable(baseline);
  return baseline;
}

export async function updateReview(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'updateReview'> },
) {
  const { repos, actor } = ctx;
  const reviewId = String(input.reviewId);
  const body = input.body;
  const existing = await loadReview(repos, reviewId);
  assertReviewNotClosed(existing);

  const title = body.title !== undefined ? normalizeReviewTitle(body.title) : undefined;
  const materials: MaterialRef[] | undefined =
    body.materials !== undefined ? validateMaterialRefs(body.materials) : undefined;
  const requestedBaselineId =
    body.baselineId !== undefined ? body.baselineId?.trim() || null : undefined;
  const requestedModelId =
    body.reviewModelId !== undefined ? body.reviewModelId?.trim() || null : undefined;
  const requestedExpertGroupId =
    body.expertGroupId !== undefined ? body.expertGroupId?.trim() || null : undefined;

  let clearedObjectiveItemIds: Array<{ executionId: string; itemIds: string[] }> = [];
  let unboundRubricIds: string[] = [];
  let reviewBaseline: RubricBaseline | undefined;
  await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    assertReviewNotClosed(review);
    await assertReviewBizAdminNoConflict(tx, actor, review);
    reviewBaseline = await tx.rubrics.findReviewBaseline(reviewId);
    // 改选：把所选基线的内容复制进本评审的临时基线（修订号加一、确认失效），须筹备中。
    // 传 null 不清除已有的评审基线（评审基线一经建立就保留，只能被覆盖）。
    // 再次提交评审基线当前来源的同一份基线时什么也不做。
    const reselect =
      !!requestedBaselineId && requestedBaselineId !== reviewBaseline?.copiedFromBaselineId;
    if (requestedBaselineId !== undefined && !requestedBaselineId && reviewBaseline) {
      throw new DomainError(
        'VALIDATION_ERROR',
        '评审已有评分模型基线，不能清空；可改选其他基线或导入新的评分模型',
      );
    }
    let source: RubricBaseline | undefined;
    if (reselect) source = await loadSelectableBaseline(tx, requestedBaselineId);
    // 改选评审模型：须还没有开评（开评时已记下评审规则）
    const modelChanged =
      requestedModelId !== undefined && requestedModelId !== review.reviewModelId;
    if (modelChanged) {
      assertReviewModelChangeable(review);
      if (requestedModelId) await requireSelectableReviewModel(tx, requestedModelId);
      await tx.reviews.updateReview(reviewId, { reviewModelId: requestedModelId });
    }

    const groupChanged =
      requestedExpertGroupId !== undefined && requestedExpertGroupId !== review.expertGroupId;
    if (groupChanged) {
      if (requestedExpertGroupId) {
        const group = await tx.expertGroups.findExpertGroupById(requestedExpertGroupId);
        if (!group) throw new DomainError('NOT_FOUND', '指定的专家组不存在');
        if (!group.isActive) {
          throw new DomainError('VALIDATION_ERROR', `专家组「${group.name}」已停用`);
        }
      }
      await tx.reviews.updateReview(reviewId, { expertGroupId: requestedExpertGroupId });
    }

    if (materials !== undefined) await tx.reviews.updateReview(reviewId, { materials });
    if (title !== undefined) await renameReview(tx, review, title);
    if (reselect && source) {
      const done = await reselectReviewRubric(tx, review, source, actor.id);
      // 选用往次评审已冻结的评审基线，即派生自那次评审
      await tx.reviews.updateReview(reviewId, {
        derivedFromReviewId: source.kind === 'REVIEW' ? source.reviewId : null,
      });
      reviewBaseline = done.baseline;
      unboundRubricIds = done.unboundRubricIds;
      clearedObjectiveItemIds = done.clearedObjectiveItemIds;
    }
    // 改名、改选评审模型与评分模型同步回评审任务
    const taskPatch = {
      ...(title !== undefined && title !== review.title ? { name: title } : {}),
      ...(modelChanged ? { reviewModelId: requestedModelId } : {}),
      ...(reselect && source ? { rubricId: source.rubricId } : {}),
    };
    if (review.taskId && Object.keys(taskPatch).length > 0) {
      await tx.tasks.updateTask(review.taskId, taskPatch, actor.id);
    }

    const reviewTask = review.taskId ? await tx.tasks.findTask(review.taskId) : undefined;
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'updateReview',
      objectType: 'Review',
      objectId: reviewId,
      action: 'REVIEW_UPDATED',
      targetType: 'REVIEW',
      coordinates: {
        projectSetId: reviewTask?.projectSetId ?? null,
        taskId: review.taskId ?? null,
      },
      publicFact: {
        title: title ?? review.title,
        baselineId: reviewBaseline?.id ?? null,
        rubricChanged: reselect,
        ...(modelChanged ? { reviewModelId: requestedModelId } : {}),
        ...(groupChanged ? { expertGroupId: requestedExpertGroupId } : {}),
        ...(reselect ? { sourceBaselineId: requestedBaselineId } : {}),
        ...(unboundRubricIds.length > 0 ? { unboundRubricIds } : {}),
        ...(clearedObjectiveItemIds.length > 0 ? { clearedObjectiveItemIds } : {}),
      },
    });
  });

  return { ...(await getReview(ctx, { reviewId })), clearedObjectiveItemIds };
}
