/**
 * 跨项目评审。一次评审属于一个评审种类与研发阶段，包含若干项目；
 * 每个项目在评审内有一个评审项（activity.review_id）。评分模型只在评审层设置，
 * 评审内所有评审项共用；专家来自评审任务分派。
 * 新建评审时明确选“派生自”往次评审（复制其已冻结的评审基线）、选一份可选用的基线（初始基线或已冻结的评审基线），
 * 或都不选（稍后导入）；所选内容复制为本评审的临时基线。评审项的再评规则就是评审基线里的再评规则。
 * 筹备中的评审可以废弃（删除评审、评审项、执行节点、任务与评审基线，审计保留）。
 *
 * 本文件：新建、修改、调整关联项目与废弃评审。
 */
import crypto from 'node:crypto';
import { assertReviewKindUsable } from '../../../domain/src/review/kinds.ts';
import {
  assertReviewNotClosed,
  formatReviewCode,
  normalizeReviewTitle,
  planReviewProjects,
} from '../../../domain/src/review/reviews.ts';
import type { Review, ReviewExecution, RubricBaseline } from '../../../domain/src/review/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import { validateMaterialRefs } from '../../../domain/src/research/actions.ts';
import type {
  Activity,
  MaterialRef,
  SkeletonStageDefinition,
} from '../../../domain/src/research/types.ts';
import {
  assertBaselineSelectable,
  assertReviewRubricEditable,
  retryPolicyOfRubric,
} from '../../../domain/src/review/rubric-model.ts';
import type { ReqBody, UseCaseContext } from '../context.ts';
import { copyIntoReviewBaseline, syncReviewRubricToItems } from '../rubric-baselines.ts';
import { detachProjectsFromReviewTasks } from '../assignments/review-tasks.ts';
import { loadReview, uniqueIds } from '../review-shared.ts';
import { getReview } from './queries.ts';
import { actorRoleOf } from '../../../domain/src/common/permissions.ts';

/** 选用基线：初始基线，或已冻结的评审基线（临时基线不能选）。 */
async function loadSelectableBaseline(repos: RepositoryBundle, baselineId: string) {
  const baseline = await repos.rubrics.findBaselineById(baselineId);
  if (!baseline) throw new DomainError('NOT_FOUND', '指定的评分模型基线不存在');
  assertBaselineSelectable(baseline);
  return baseline;
}

async function assertProjectsExist(repos: RepositoryBundle, projectIds: string[]): Promise<void> {
  for (const id of projectIds) {
    if (!(await repos.projects.findProjectById(id))) {
      throw new DomainError('NOT_FOUND', `项目不存在：${id}`);
    }
  }
}

/** 为项目生成评审项：阶段取自评审，标题沿用评审标题，评分模型与再评规则取评审基线。 */
async function createReviewItem(
  tx: RepositoryBundle,
  params: {
    review: Review;
    baseline: RubricBaseline | undefined;
    stage: SkeletonStageDefinition;
    projectId: string;
    actorId: string;
  },
): Promise<string> {
  const { review, baseline, stage, projectId, actorId } = params;
  const existing = await tx.activities.listActivitiesByProject(projectId);
  const activityId = crypto.randomUUID();
  await tx.activities.createActivity({
    id: activityId,
    projectId,
    activityType: 'REVIEW',
    stageCode: stage.stageCode,
    stageName: stage.name,
    stageOrder: stage.sortOrder,
    title: review.title,
    description: null,
    sortOrder: existing.filter((a) => a.stageCode === stage.stageCode).length + 1,
    dependsOnActivityId: null,
    materials: [],
    createdBy: actorId,
    reviewId: review.id,
  });
  await tx.executions.upsertReviewSpec({
    activityId,
    rubricBaselineId: baseline?.id ?? null,
    retryPolicy: retryPolicyOfRubric(baseline),
  });
  return activityId;
}

async function findReviewStage(
  repos: RepositoryBundle,
  stageCode: string,
): Promise<SkeletonStageDefinition> {
  const stages = await repos.stages.listStageDefinitions(true);
  const stage = stages.find((s) => s.stageCode === stageCode);
  if (!stage) throw new DomainError('VALIDATION_ERROR', `评审所属阶段 ${stageCode} 不存在`);
  return stage;
}

export async function createReview(ctx: UseCaseContext, input: { body: ReqBody<'createReview'> }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const body = input.body;
  const title = normalizeReviewTitle(body.title);
  const kind = assertReviewKindUsable(
    await repos.reviewKinds.findReviewKind(body.kindCode.trim().toUpperCase()),
  );
  const stage = await findReviewStage(repos, kind.stageCode);
  if (!stage.isActive) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `评审种类「${kind.name}」绑定的阶段已停用，不能新建评审`,
    );
  }

  // 派生自往次评审（复制其已冻结的评审基线）与选用基线二选一；都不传即暂不带评分模型。
  const derivedId = body.derivedFromReviewId?.trim() || null;
  const requestedBaselineId = body.baselineId?.trim() || null;
  if (derivedId && requestedBaselineId) {
    throw new DomainError('VALIDATION_ERROR', '“派生自往次评审”与“选用评分模型基线”只能选一种');
  }
  let source: RubricBaseline | undefined;
  let derivedFromReviewId: string | null = null;
  if (derivedId) {
    const sourceReview = await loadReview(repos, derivedId);
    source = await repos.rubrics.findReviewBaseline(sourceReview.id);
    // 被派生的评审须已开评：开评时评审基线才冻结，内容不会再变
    if (!source?.frozenAt) {
      throw new DomainError(
        'RUBRIC_NOT_COMPLETED',
        `评审「${sourceReview.title}」还没有开评，评审基线尚未冻结，不能派生`,
      );
    }
    derivedFromReviewId = sourceReview.id;
  } else if (requestedBaselineId) {
    source = await loadSelectableBaseline(repos, requestedBaselineId);
  }
  const materials = validateMaterialRefs(body.materials ?? []);
  const projectIds = uniqueIds(body.projectIds);
  await assertProjectsExist(repos, projectIds);

  const reviewId = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    // 审查第 2 项：编号由按年份的计数表原子递增，并发新建不会撞号；编号不复用。
    const year = new Date().getFullYear();
    const reviewCode = formatReviewCode(year, await tx.reviews.allocateReviewCodeSeq(year));
    await tx.reviews.createReview({
      id: reviewId,
      reviewCode,
      title,
      kindCode: kind.kindCode,
      stageCode: stage.stageCode,
      derivedFromReviewId,
      materials,
      createdBy: actor.id,
    });
    const review = (await tx.reviews.findReviewById(reviewId))!;
    const baseline = source
      ? await copyIntoReviewBaseline(tx, review, source, actor.id)
      : undefined;
    for (const projectId of projectIds) {
      await createReviewItem(tx, { review, baseline, stage, projectId, actorId: actor.id });
    }
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'REVIEW_CREATED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        reviewCode,
        title,
        kindCode: kind.kindCode,
        sourceBaselineId: source?.id ?? null,
        rubricId: source?.rubricId ?? null,
        derivedFromReviewId,
        projectIds,
      },
      clientIp,
    });
  });

  return getReview(ctx, { reviewId });
}

export async function updateReview(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'updateReview'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  const body = input.body;
  const existing = await loadReview(repos, reviewId);
  assertReviewNotClosed(existing);

  const title = body.title !== undefined ? normalizeReviewTitle(body.title) : undefined;
  const materials: MaterialRef[] | undefined =
    body.materials !== undefined ? validateMaterialRefs(body.materials) : undefined;
  const requestedBaselineId =
    body.baselineId !== undefined ? body.baselineId?.trim() || null : undefined;

  let clearedObjectiveItemIds: Array<{ executionId: string; itemIds: string[] }> = [];
  let unboundRubricIds: string[] = [];
  let reviewBaseline: RubricBaseline | undefined;
  await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    assertReviewNotClosed(review);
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
    if (reselect) {
      assertReviewRubricEditable(review);
      source = await loadSelectableBaseline(tx, requestedBaselineId);
    }

    await tx.reviews.updateReview(reviewId, { title, materials });

    const items = await tx.activities.listActivitiesByReview(reviewId);
    for (const item of items) {
      // 评审项标题沿用评审标题：只同步未单独改过的评审项。
      if (title !== undefined && item.title === review.title) {
        await tx.activities.updateActivity(item.id, { title });
      }
    }
    if (reselect && source) {
      // 加锁顺序统一为 评审 → 评分模型 → 基线：先解绑原先绑定在本评审上的评分模型，
      // 再把所选基线复制进评审基线，并把再评规则、筹备中的执行同步到新内容。
      unboundRubricIds = await tx.rubrics.unbindReview(reviewId);
      reviewBaseline = await copyIntoReviewBaseline(tx, review, source, actor.id);
      clearedObjectiveItemIds = (await syncReviewRubricToItems(tx, review, reviewBaseline))
        .clearedObjectiveItemIds;
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'REVIEW_UPDATED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        title: title ?? review.title,
        baselineId: reviewBaseline?.id ?? null,
        rubricChanged: reselect,
        ...(reselect ? { sourceBaselineId: requestedBaselineId } : {}),
        ...(unboundRubricIds.length > 0 ? { unboundRubricIds } : {}),
        ...(clearedObjectiveItemIds.length > 0 ? { clearedObjectiveItemIds } : {}),
      },
      clientIp,
    });
  });

  return { ...(await getReview(ctx, { reviewId })), clearedObjectiveItemIds };
}

/** 设置评审包含的项目（整表）：新增项目生成评审项，移出项目删除尚未开评的评审项。 */
export async function setReviewProjects(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'setReviewProjects'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  await loadReview(repos, reviewId);
  const targetProjectIds = uniqueIds(input.body.projectIds);
  await assertProjectsExist(repos, targetProjectIds);

  const result = await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    const kind = await tx.reviewKinds.findReviewKind(review.kindCode);
    if (!kind) throw new DomainError('NOT_FOUND', '评审种类不存在');
    const items = await tx.activities.listActivitiesByReview(reviewId);
    const executionsByItem = new Map<string, ReviewExecution[]>();
    for (const item of items) {
      executionsByItem.set(item.id, await tx.executions.listExecutionsByActivity(item.id));
    }
    const plan = planReviewProjects({ review, kind, items, executionsByItem, targetProjectIds });

    for (const item of plan.removeItems) {
      await assertNoDependents(tx, item);
      await tx.activities.deleteUnstartedActivity(item.id);
    }
    // 移出的项目同步从任务里拿掉；新加入的项目不自动分派，由管理员按上次参数确认重新分派。
    await detachProjectsFromReviewTasks(
      tx,
      reviewId,
      plan.removeItems.map((i) => i.projectId),
    );
    const stage = await findReviewStage(tx, review.stageCode);
    const baseline = await tx.rubrics.findReviewBaseline(reviewId);
    for (const projectId of plan.addProjectIds) {
      await createReviewItem(tx, { review, baseline, stage, projectId, actorId: actor.id });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'REVIEW_PROJECTS_SET',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        added: plan.addProjectIds,
        removed: plan.removeItems.map((i) => i.projectId),
      },
      clientIp,
    });
    return { added: plan.addProjectIds.length, removed: plan.removeItems.length };
  });

  return { ...result, ...(await getReview(ctx, { reviewId })) };
}

async function assertNoDependents(
  tx: RepositoryBundle,
  item: Activity,
  action = '移出项目',
): Promise<void> {
  const siblings = await tx.activities.listActivitiesByProject(item.projectId);
  const dependent = siblings.find((a) => a.dependsOnActivityId === item.id);
  if (dependent) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `活动「${dependent.title}」依赖评审项「${item.title}」，请先解除依赖再${action}`,
    );
  }
}

/**
 * 废弃筹备中的评审（物理删除，用于建错或不再需要的评审；已开评的用撤回）。
 * 删除评审的任务与分派、各评审项及其执行节点与客观数据、评审本身，
 * 以及评审基线（随评审级联删除；绑定在本评审上的评分模型随之解绑，初始基线保留）；审计保留，评审编号不复用。
 */
export async function discardReview(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'discardReview'> },
): Promise<void> {
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  const reason = input.body.reason.trim();
  await repos.runInTx(async (tx) => {
    const review = await tx.reviews.findReviewByIdForUpdate(reviewId);
    if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
    if (review.status !== 'PLANNING') {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        '只有筹备中的评审可以废弃；已开评的评审项请用撤回',
      );
    }
    const items = await tx.activities.listActivitiesByReview(reviewId);
    for (const item of items) await assertNoDependents(tx, item, '废弃评审');
    const taskCount = await tx.tasks.deleteTasksBySource('REVIEW', reviewId);
    for (const item of items) await tx.activities.deleteUnstartedActivity(item.id);
    const baseline = await tx.rubrics.findReviewBaseline(reviewId);
    await tx.reviews.deleteReview(reviewId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'REVIEW_DISCARDED',
      targetType: 'REVIEW',
      targetId: reviewId,
      reason,
      diffSnapshot: {
        code: review.reviewCode,
        title: review.title,
        itemCount: items.length,
        taskCount,
        reason,
        ...(baseline ? { discardedBaselineId: baseline.id, rubricId: baseline.rubricId } : {}),
      },
      clientIp,
    });
  });
}
