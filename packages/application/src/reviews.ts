import crypto from 'node:crypto';
import { assertReviewKindUsable } from '../../domain/src/activities/review/kinds.ts';
import {
  assertCanCloseReview,
  assertReviewNotClosed,
  formatReviewCode,
  hasReviewItemStarted,
  isTerminalReviewItemStatus,
  normalizeReviewTitle,
  planReviewProjects,
} from '../../domain/src/activities/review/reviews.ts';
import type {
  Review,
  ReviewExecution,
  ReviewStatus,
  RubricRecord,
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
  assertRubricEditLockHeld,
  assertRubricSelectable,
  isReviewRubricConfirmed,
  retryPolicyOfRubric,
} from '../../domain/src/activities/review/rubric-model.ts';
import type { QueryInput, ReqBody, UseCaseContext } from './context.ts';
import {
  completeReviewRubric,
  discardOwnedDraft,
  renewedRubricLock,
  syncReviewRubricToItems,
} from './review-rubric.ts';
import { detachProjectsFromReviewTasks, groupBy, listActiveReviewTasks } from './review-tasks.ts';

/**
 * v6 第 3 步：跨项目评审。一次评审属于一个评审种类与研发阶段，包含若干项目；
 * 每个项目在评审内有一个评审项（activity.review_id）。评分模型只在评审层设置，
 * 评审内所有评审项共用；专家来自评审任务分派。
 * v7.4：新建评审时明确选“派生自”往次评审（带出其已完成的版本）、选一个完成版本，
 * 或都不选（稍后导入）；评审种类不再带默认值。评审项的再评规则就是所用版本里的再评规则。
 * 筹备中的评审可以废弃（删除评审、评审项、执行节点、任务与自己的未完成版本，审计保留）。
 */

const REVIEW_STATUSES: ReadonlySet<string> = new Set(['PLANNING', 'IN_PROGRESS', 'CLOSED']);

function uniqueIds(ids: ReadonlyArray<string | number> | undefined): string[] {
  return [...new Set((ids ?? []).map((x) => String(x).trim()))].filter(Boolean);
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

/** 为项目生成评审项：阶段取自评审，标题沿用评审标题，评分模型与再评规则取评审所用版本。 */
async function createReviewItem(
  tx: RepositoryBundle,
  params: {
    review: Review;
    rubric: RubricRecord | undefined;
    stage: SkeletonStageDefinition;
    projectId: string;
    actorId: string;
  },
): Promise<string> {
  const { review, rubric, stage, projectId, actorId } = params;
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
    retryPolicy: retryPolicyOfRubric(rubric),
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
  const [kind, rubric, items, stages, batches, derivedFrom] = await Promise.all([
    repos.reviewKinds.findReviewKind(review.kindCode),
    review.rubricId ? repos.rubrics.findRubricById(review.rubricId) : undefined,
    repos.activities.listActivitiesByReview(review.id),
    repos.stages.listStageDefinitions(true),
    repos.batches.listBatches(),
    review.derivedFromReviewId
      ? repos.reviews.findReviewById(review.derivedFromReviewId)
      : undefined,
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
  // B 组：用户、项目、执行节点各一次批量查询，不随评审项数量增长。
  const [assigneeUsers, projectList, executionList] = await Promise.all([
    repos.users.findUsersByIds(assigneeIds),
    repos.projects.findProjectsByIds(items.map((a) => a.projectId)),
    repos.executions.listExecutionSummariesByActivityIds(items.map((a) => a.id)),
  ]);
  const assigneeNames = new Map(assigneeUsers.map((u) => [u.id, u.displayName]));
  const projectsById = new Map(projectList.map((p) => [p.id, p]));
  const executionsByActivity = groupBy(executionList, (e) => e.activityId);
  const expectedPerProject = review.dispatchParams?.expertsPerProject ?? 1;

  const itemViews = items.map((activity) => {
    const project = projectsById.get(activity.projectId);
    const executions = executionsByActivity.get(activity.id) ?? [];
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
  });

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
          owned: review.rubricOwned,
          confirmed: isReviewRubricConfirmed(review, rubric),
        }
      : null,
    derivedFrom: derivedFrom
      ? { id: derivedFrom.id, reviewCode: derivedFrom.reviewCode, title: derivedFrom.title }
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

  // v7.4：派生自往次评审（带出其已完成的版本）与选用版本二选一；都不传即不带评分模型。
  const derivedId = body.derivedFromReviewId?.trim() || null;
  const requestedRubricId = body.rubricId?.trim() || null;
  if (derivedId && requestedRubricId) {
    throw new DomainError('VALIDATION_ERROR', '“派生自往次评审”与“选用评分模型版本”只能选一种');
  }
  let rubric: RubricRecord | undefined;
  let derivedFromReviewId: string | null = null;
  if (derivedId) {
    const source = await loadReview(repos, derivedId);
    rubric = source.rubricId ? await repos.rubrics.findRubricById(source.rubricId) : undefined;
    // 被派生的评审须已开评：开评时所用版本才完成，内容不会再变
    if (source.status === 'PLANNING' || !rubric?.completedAt) {
      throw new DomainError(
        'RUBRIC_NOT_COMPLETED',
        `评审「${source.title}」还没有开评，所用评分模型尚未完成，不能派生`,
      );
    }
    derivedFromReviewId = source.id;
  } else if (requestedRubricId) {
    rubric = await loadSelectableRubric(repos, requestedRubricId);
  }
  const rubricId = rubric?.id ?? null;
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
      rubricId,
      derivedFromReviewId,
      materials,
      createdBy: actor.id,
    });
    const review = (await tx.reviews.findReviewById(reviewId))!;
    for (const projectId of projectIds) {
      await createReviewItem(tx, { review, rubric, stage, projectId, actorId: actor.id });
    }
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'REVIEW_CREATED',
      targetType: 'REVIEW',
      targetId: reviewId,
      diffSnapshot: {
        reviewCode,
        title,
        kindCode: kind.kindCode,
        rubricId,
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
  const requestedRubricId = body.rubricId !== undefined ? body.rubricId?.trim() || null : undefined;
  const now = new Date();

  let clearedObjectiveItemIds: Array<{ executionId: string; itemIds: string[] }> = [];
  let discardedRubricId: string | null = null;
  await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    assertReviewNotClosed(review);
    // v7.4：只有真的换了版本才算改选（再次提交当前版本什么也不做，也不检查是否完成），
    // 改选须筹备中且持锁；换掉后清除确认，自有的编辑中版本若无引用则删除。
    const reselect = requestedRubricId !== undefined && requestedRubricId !== review.rubricId;
    let nextRubric: RubricRecord | undefined;
    if (reselect) {
      assertReviewRubricEditable(review);
      assertRubricEditLockHeld(review, actor.id, now);
      nextRubric = requestedRubricId
        ? await loadSelectableRubric(tx, requestedRubricId)
        : undefined;
    }
    const previousOwnedId = reselect && review.rubricOwned ? review.rubricId : null;

    await tx.reviews.updateReview(reviewId, {
      title,
      materials,
      ...(reselect
        ? {
            rubricId: nextRubric?.id ?? null,
            rubricOwned: false,
            rubricConfirmation: null,
            rubricLock: renewedRubricLock(actor.id, now),
          }
        : {}),
    });

    const items = await tx.activities.listActivitiesByReview(reviewId);
    for (const item of items) {
      // 评审项标题沿用评审标题：只同步未单独改过的评审项。
      if (title !== undefined && item.title === review.title) {
        await tx.activities.updateActivity(item.id, { title });
      }
    }
    if (reselect) {
      // 评审项的评分模型与再评规则、筹备中的执行同步到新版本。
      const updated = (await tx.reviews.findReviewById(reviewId))!;
      clearedObjectiveItemIds = (await syncReviewRubricToItems(tx, updated, nextRubric))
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
        rubricId: reselect ? (nextRubric?.id ?? null) : review.rubricId,
        rubricChanged: reselect,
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
    const rubric = review.rubricId ? await tx.rubrics.findRubricById(review.rubricId) : undefined;
    for (const projectId of plan.addProjectIds) {
      await createReviewItem(tx, { review, rubric, stage, projectId, actorId: actor.id });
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
 * v7.4：废弃筹备中的评审（物理删除，用于建错或不再需要的评审；已开评的用撤回）。
 * 删除评审的任务与分派、各评审项及其执行节点与客观数据、评审本身，
 * 以及评审自己的未完成版本；审计保留，评审编号不复用。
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
    await tx.reviews.deleteReview(reviewId);
    const discardedRubricId =
      review.rubricOwned && (await discardOwnedDraft(tx, review.rubricId)) ? review.rubricId : null;
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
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
        ...(discardedRubricId ? { discardedRubricId } : {}),
      },
      clientIp,
    });
  });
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
 * 评审项开评时调用：评审由筹备中转为进行中，所选评分模型版本标为完成（v7.3），
 * 并清除评分模型修改锁（v7.4：开评后不能再改，锁已无意义）。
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
    await tx.reviews.updateReview(review.id, { status: 'IN_PROGRESS', rubricLock: null });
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

/**
 * 审查第 1 项：加锁顺序统一为 评审 → 评审项 → 执行节点。评分模型的修改、改选、废弃与关闭评审
 * 都先锁评审再动评审项与执行节点；开评、出分、撤回等执行用例若先锁执行节点再锁评审，
 * 在 PostgreSQL 上会与它们互相等待。这里先不加锁读出归属，再按顺序加锁。
 */
export async function lockActivityChain(
  tx: RepositoryBundle,
  activityId: string,
): Promise<{ activity: Activity; review: Review | undefined }> {
  const peek = await tx.activities.findActivityById(activityId);
  if (!peek) throw new DomainError('NOT_FOUND', '活动不存在');
  const review = peek.reviewId
    ? await tx.reviews.findReviewByIdForUpdate(peek.reviewId)
    : undefined;
  const activity = await tx.activities.findActivityByIdForUpdate(activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');
  return { activity, review };
}

/** 同上，从执行节点出发：评审 → 评审项 → 执行节点。 */
export async function lockExecutionChain(
  tx: RepositoryBundle,
  execId: string,
): Promise<{ exec: ReviewExecution; activity: Activity; review: Review | undefined }> {
  const peek = await tx.executions.findExecutionById(execId);
  if (!peek) throw new DomainError('NOT_FOUND', '未找到评审执行记录');
  const { activity, review } = await lockActivityChain(tx, peek.activityId);
  const exec = await tx.executions.findExecutionByIdForUpdate(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');
  return { exec, activity, review };
}

/** 评审项所属的评审（执行相关用例用来检查评审是否已关闭、评分模型是否被改动）。 */
export async function findItemReview(
  repos: RepositoryBundle,
  activity: Activity,
): Promise<Review | undefined> {
  return activity.reviewId ? repos.reviews.findReviewById(activity.reviewId) : undefined;
}
