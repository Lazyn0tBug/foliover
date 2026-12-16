import crypto from 'node:crypto';
import { assertReviewKindUsable } from '../../domain/src/activities/review/kinds.ts';
import {
  assertCanChangeReviewRules,
  assertCanCloseReview,
  assertReviewNotClosed,
  hasReviewItemStarted,
  isTerminalReviewItemStatus,
  nextReviewCode,
  normalizeReviewTitle,
  planReviewProjects,
} from '../../domain/src/activities/review/reviews.ts';
import type {
  Review,
  ReviewExecution,
  ReviewStatus,
} from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { validateMaterialRefs } from '../../domain/src/skeleton/actions.ts';
import type {
  Activity,
  ActivityStatus,
  MaterialRef,
  SkeletonStageDefinition,
} from '../../domain/src/skeleton/types.ts';
import {
  assertReviewRubricEditable,
  assertRubricSelectable,
  isReviewRubricConfirmed,
} from '../../domain/src/activities/review/rubric-model.ts';
import { type RetryPolicyDTO, validateRetryPolicy } from '../../rubric-core/src/index.ts';
import type { QueryInput, ReqBody, UseCaseContext } from './context.ts';
import {
  completeReviewRubric,
  discardOwnedDraft,
  syncReviewRubricToItems,
} from './review-rubric.ts';
import { detachProjectsFromReviewTasks, listActiveReviewTasks } from './review-tasks.ts';

/**
 * v6 第 3 步：跨项目评审。一次评审属于一个评审种类与研发阶段，包含若干项目；
 * 每个项目在评审内有一个评审项（activity.review_id）。评分体系与再评约定只在评审层设置，
 * 评审内所有评审项共用；专家仍在各评审项的执行中手工选择（任务分派在下一步）。
 */

const REVIEW_STATUSES: ReadonlySet<string> = new Set(['PLANNING', 'IN_PROGRESS', 'CLOSED']);

function uniqueIds(ids: ReadonlyArray<string | number> | undefined): string[] {
  return [...new Set((ids ?? []).map((x) => String(x).trim()))].filter(Boolean);
}

function parseRetryPolicy(raw: unknown): RetryPolicyDTO {
  const rp = validateRetryPolicy(raw);
  if (!rp.valid || !rp.data) {
    throw new DomainError('VALIDATION_ERROR', `再评约定无效：${rp.errors.join('；')}`);
  }
  return rp.data;
}

/** 选用评分模型：只能选完成的版本。 */
async function loadSelectableRubric(repos: RepositoryBundle, rubricId: string) {
  const rubric = await repos.rubrics.findRubricById(rubricId);
  if (!rubric) throw new DomainError('NOT_FOUND', '指定的评分模型不存在');
  assertRubricSelectable(rubric);
  return rubric;
}

async function loadReview(repos: RepositoryBundle, reviewId: string): Promise<Review> {
  const review = await repos.reviews.findReviewById(reviewId);
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  return review;
}

async function assertProjectsExist(repos: RepositoryBundle, projectIds: string[]): Promise<void> {
  for (const id of projectIds) {
    if (!(await repos.projects.findProjectById(id))) {
      throw new DomainError('NOT_FOUND', `项目不存在：${id}`);
    }
  }
}

/** 为项目生成评审项：阶段取自评审，标题沿用评审标题，评分规则复制评审的设置。 */
async function createReviewItem(
  tx: RepositoryBundle,
  params: { review: Review; stage: SkeletonStageDefinition; projectId: string; actorId: string },
): Promise<string> {
  const { review, stage, projectId, actorId } = params;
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
    rubricId: review.rubricId,
    retryPolicy: review.retryPolicy,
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

export async function listReviews(
  ctx: UseCaseContext,
  input: { query: QueryInput<'listReviews'> },
) {
  const q = input.query;
  const status = q.status ? q.status.toUpperCase() : '';
  if (status && !REVIEW_STATUSES.has(status)) {
    throw new DomainError('VALIDATION_ERROR', `无效的评审状态：${q.status}`);
  }
  const reviews = await ctx.repos.reviews.listReviews({
    stageCode: q.stageCode ? q.stageCode.toUpperCase() : undefined,
    kindCode: q.kindCode ? q.kindCode.toUpperCase() : undefined,
    status: (status || undefined) as ReviewStatus | undefined,
    batchId: q.batchId || undefined,
  });
  return { reviews };
}

export async function getReview(ctx: UseCaseContext, input: { reviewId: string }) {
  const { repos } = ctx;
  const review = await loadReview(repos, String(input.reviewId));
  const [kind, rubric, items, stages, batches] = await Promise.all([
    repos.reviewKinds.findReviewKind(review.kindCode),
    review.rubricId ? repos.rubrics.findRubricById(review.rubricId) : undefined,
    repos.activities.listActivitiesByReview(review.id),
    repos.stages.listStageDefinitions(true),
    repos.batches.listBatches(),
  ]);
  const batchNames = new Map(batches.map((b) => [b.id, b.name]));
  const tasks = await listActiveReviewTasks(repos, review.id);
  const assigneesByProject = new Map<string, string[]>();
  for (const task of tasks) {
    for (const projectId of task.projectIds) {
      const list = assigneesByProject.get(projectId) ?? [];
      if (!list.includes(task.assigneeId)) list.push(task.assigneeId);
      assigneesByProject.set(projectId, list);
    }
  }
  const assigneeIds = [...new Set(tasks.map((t) => t.assigneeId))];
  const assigneeNames = new Map(
    (await Promise.all(assigneeIds.map((id) => repos.admin.findUserById(id))))
      .filter((u): u is NonNullable<typeof u> => !!u)
      .map((u) => [u.id, u.displayName]),
  );
  const expectedPerProject = review.dispatchParams?.expertsPerProject ?? 1;

  const itemViews = await Promise.all(
    items.map(async (activity) => {
      const [project, executions] = await Promise.all([
        repos.projects.findProjectById(activity.projectId),
        repos.executions.listExecutionsByActivity(activity.id),
      ]);
      const current = executions.find((e) => e.id === activity.currentExecutionId);
      const started = hasReviewItemStarted(executions);
      const assignees = (assigneesByProject.get(activity.projectId) ?? []).map((userId) => ({
        userId,
        displayName: assigneeNames.get(userId) ?? userId,
      }));
      return {
        activity,
        project: project
          ? {
              id: project.id,
              projectCode: project.projectCode,
              name: project.name,
              batchName: project.batchId ? (batchNames.get(project.batchId) ?? null) : null,
            }
          : null,
        executionCount: executions.filter((e) => !e.isRevoked).length,
        started,
        // v6：评审项的专家来自评审任务；未开评且人数不足的需要（重新）分派。
        assignees,
        needsDispatch: !started && assignees.length < expectedPerProject,
        currentExecution: current
          ? {
              id: current.id,
              depth: current.depth,
              lifecycleStatus: current.lifecycleStatus,
              outcome: current.outcome ?? null,
              finalScore: current.finalScore ?? null,
            }
          : null,
      };
    }),
  );

  return {
    review,
    kind: kind
      ? { kindCode: kind.kindCode, name: kind.name, allowLateJoin: kind.allowLateJoin }
      : null,
    stageName: stages.find((s) => s.stageCode === review.stageCode)?.name ?? null,
    rubricMeta: rubric
      ? {
          id: rubric.id,
          code: rubric.code,
          name: rubric.name,
          version: rubric.version,
          completed: !!rubric.completedAt,
          revision: rubric.revision,
          owned: review.rubricOwned,
          confirmed: isReviewRubricConfirmed(review, rubric),
        }
      : null,
    items: itemViews,
    dispatch: {
      params: review.dispatchParams,
      taskCount: tasks.length,
      needsDispatchCount: itemViews.filter((i) => i.needsDispatch).length,
    },
  };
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

  // v7.3：未指定时取评审种类默认评分模型的最新完成版本。
  let rubricId: string | null = null;
  if (body.rubricId !== undefined) {
    const requested = body.rubricId?.trim();
    rubricId = requested ? (await loadSelectableRubric(repos, requested)).id : null;
  } else if (kind.defaultRubricCode) {
    rubricId = (await repos.rubrics.findLatestCompletedRubric(kind.defaultRubricCode))?.id ?? null;
  }
  const retryPolicy =
    body.retryPolicy !== undefined ? parseRetryPolicy(body.retryPolicy) : kind.defaultRetryPolicy;
  const materials = validateMaterialRefs(body.materials ?? []);
  const projectIds = uniqueIds(body.projectIds);
  await assertProjectsExist(repos, projectIds);

  const reviewId = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    const reviewCode = nextReviewCode(await tx.reviews.listReviewCodes(), new Date().getFullYear());
    await tx.reviews.createReview({
      id: reviewId,
      reviewCode,
      title,
      kindCode: kind.kindCode,
      stageCode: stage.stageCode,
      rubricId,
      retryPolicy,
      materials,
      createdBy: actor.id,
    });
    const review = (await tx.reviews.findReviewById(reviewId))!;
    for (const projectId of projectIds) {
      await createReviewItem(tx, { review, stage, projectId, actorId: actor.id });
    }
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'REVIEW_CREATED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: { reviewCode, title, kindCode: kind.kindCode, rubricId, projectIds },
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
  const changesRubric = body.rubricId !== undefined;
  const changesRules = changesRubric || body.retryPolicy !== undefined;
  const nextRubric =
    changesRubric && body.rubricId?.trim()
      ? await loadSelectableRubric(repos, body.rubricId.trim())
      : undefined;
  const nextRubricId = changesRubric ? (nextRubric?.id ?? null) : existing.rubricId;
  const nextRetryPolicy =
    body.retryPolicy !== undefined ? parseRetryPolicy(body.retryPolicy) : existing.retryPolicy;

  let clearedObjectiveItemIds: Array<{ executionId: string; itemIds: string[] }> = [];
  let discardedRubricId: string | null = null;
  await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    assertReviewNotClosed(review);
    if (changesRubric) assertReviewRubricEditable(review);
    if (changesRules) assertCanChangeReviewRules(review);
    // v7.3：改选成另一个版本时清除确认；自有的编辑中版本被换掉后若无引用则删除。
    const reselect = changesRubric && nextRubricId !== review.rubricId;
    const previousOwnedId = reselect && review.rubricOwned ? review.rubricId : null;

    await tx.reviews.updateReview(reviewId, {
      title,
      materials,
      rubricId: changesRules ? nextRubricId : undefined,
      retryPolicy: changesRules ? nextRetryPolicy : undefined,
      ...(reselect ? { rubricOwned: false, rubricConfirmation: null } : {}),
    });

    const items = await tx.activities.listActivitiesByReview(reviewId);
    for (const item of items) {
      // 评审项标题沿用评审标题：只同步未单独改过的评审项。
      if (title !== undefined && item.title === review.title) {
        await tx.activities.updateActivity(item.id, { title });
      }
    }
    if (changesRules) {
      // 评审项规则与筹备中的执行同步到当前评分模型与再评约定。
      const updated = (await tx.reviews.findReviewById(reviewId))!;
      const rubric = reselect
        ? nextRubric
        : updated.rubricId
          ? await tx.rubrics.findRubricById(updated.rubricId)
          : undefined;
      clearedObjectiveItemIds = (await syncReviewRubricToItems(tx, updated, rubric))
        .clearedObjectiveItemIds;
      if (previousOwnedId && (await discardOwnedDraft(tx, previousOwnedId))) {
        discardedRubricId = previousOwnedId;
      }
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'REVIEW_UPDATED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        title: title ?? review.title,
        rubricId: nextRubricId,
        rulesChanged: changesRules,
        ...(discardedRubricId ? { discardedRubricId } : {}),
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
    // v6：移出的项目同步从任务里拿掉；新加入的项目不自动分派，由管理员按上次参数确认重新分派。
    await detachProjectsFromReviewTasks(
      tx,
      reviewId,
      plan.removeItems.map((i) => i.projectId),
    );
    const stage = await findReviewStage(tx, review.stageCode);
    for (const projectId of plan.addProjectIds) {
      await createReviewItem(tx, { review, stage, projectId, actorId: actor.id });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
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

async function assertNoDependents(tx: RepositoryBundle, item: Activity): Promise<void> {
  const siblings = await tx.activities.listActivitiesByProject(item.projectId);
  const dependent = siblings.find((a) => a.dependsOnActivityId === item.id);
  if (dependent) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `活动「${dependent.title}」依赖评审项「${item.title}」，请先解除依赖再移出项目`,
    );
  }
}

/** 全部评审项进入终态（通过或未通过不可再评）后关闭评审。 */
export async function closeReview(ctx: UseCaseContext, input: { reviewId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  await loadReview(repos, reviewId);

  await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    const items = await tx.activities.listActivitiesByReview(reviewId);
    assertCanCloseReview(review, items);
    await tx.reviews.updateReview(reviewId, { status: 'CLOSED' });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'REVIEW_CLOSED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: { itemCount: items.length },
      clientIp,
    });
  });

  return getReview(ctx, { reviewId });
}

/**
 * 评审项开评时调用：评审由筹备中转为进行中，所选评分模型版本标为完成（v7.3）。
 */
export async function markReviewStarted(
  tx: RepositoryBundle,
  activity: Activity,
  ctx: Pick<UseCaseContext, 'actor' | 'traceId' | 'clientIp'>,
): Promise<void> {
  if (!activity.reviewId) return;
  const review = await tx.reviews.findReviewByIdForUpdate(activity.reviewId);
  if (!review) return;
  if (review.status === 'PLANNING') {
    await tx.reviews.updateReview(review.id, { status: 'IN_PROGRESS' });
  }
  await completeReviewRubric(tx, review, ctx);
}

/**
 * 已关闭的评审不重新开放；只有废止（撤回）某个评审项的结果、使该项回到未结束状态时，
 * 评审随之回到进行中，以便该项继续评审。返回评审是否因此恢复。
 */
export async function resumeReviewAfterRevoke(
  tx: RepositoryBundle,
  review: Review,
  itemStatus: ActivityStatus,
): Promise<boolean> {
  if (review.status !== 'CLOSED' || isTerminalReviewItemStatus(itemStatus)) return false;
  await tx.reviews.updateReview(review.id, { status: 'IN_PROGRESS' });
  return true;
}

/** 评审项所属的评审（执行相关用例用来检查评审是否已关闭、评分体系是否被改动）。 */
export async function findItemReview(
  repos: RepositoryBundle,
  activity: Activity,
): Promise<Review | undefined> {
  return activity.reviewId ? repos.reviews.findReviewById(activity.reviewId) : undefined;
}
