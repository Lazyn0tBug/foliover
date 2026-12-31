import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { findStage } from '../../domain/src/research/stages.ts';
import type { Activity } from '../../domain/src/research/types.ts';
import {
  formatReviewCode,
  hasReviewItemStarted,
  isTerminalReviewItemStatus,
  normalizeReviewTitle,
} from '../../domain/src/review/reviews.ts';
import { planRevokeOrAbortExecution } from '../../domain/src/review/execution/finish.ts';
import { projectReviewActivityState } from '../../domain/src/review/execution/state.ts';
import { assertReviewRubricEditable } from '../../domain/src/review/rubric-model.ts';
import { assertReviewModelChangeable } from '../../domain/src/review/review-rules.ts';
import type { Review, RubricBaseline } from '../../domain/src/review/types.ts';
import type { ReviewTaskFacts } from '../../domain/src/tasks/review-progress.ts';
import type { Task } from '../../domain/src/tasks/tasks.ts';
import {
  ACTIVE_TASK_STATUSES,
  detachProjectsFromReviewTasks,
  groupBy,
  refreshReviewTaskStatuses,
} from './assignments/review-tasks.ts';
import type { UseCaseContext } from './context.ts';
import { copyIntoReviewBaseline, syncReviewRubricToItems } from './rubric-baselines.ts';
import { validConfirmationsByExecution } from './review-confirmations.ts';
import { loadItemRule } from './review-rule.ts';
import { cancelOpenItemsForActivities } from './review-sessions.ts';
import { lockActivityChain } from './reviews/locks.ts';

/**
 * 评审任务与评审（DOC-02 §4.2、§8.2）：一个评审任务对应一个评审。
 * - 评审任务建立时（建立项目集时复制，或之后增加），评审同时建立：标题取任务名称，评审种类就是任务的模板，
 *   评审模型与评分模型取任务上的（评分模型复制其初始基线为评审基线）；
 * - 评审的范围就是任务里没有移出的项目：项目加入、放回任务时加评审项，移出时删去还没开评的评审项；
 * - 任务改名、改评审模型与评分模型同步到评审，评审页改的同步回任务；开评后两者都不能改；
 * - 任务废弃时，评审（须筹备中）连同评审项、分派与评审基线一并删除。
 */

type ReviewTask = Pick<
  Task,
  'id' | 'taskKind' | 'name' | 'templateCode' | 'rubricId' | 'reviewModelId'
>;

/** 为新建的评审任务建立评审，在调用方的事务里写入；返回任务对应的评审编号 */
export async function createReviewsForTasks(
  tx: RepositoryBundle,
  tasks: readonly ReviewTask[],
  actorId: string,
): Promise<Array<{ taskId: string; reviewId: string; reviewCode: string }>> {
  const out: Array<{ taskId: string; reviewId: string; reviewCode: string }> = [];
  for (const task of tasks) {
    if (task.taskKind !== 'REVIEW') continue;
    if (await tx.reviews.findReviewByTaskId(task.id)) continue;
    const kind = await tx.reviewKinds.findReviewKind(task.templateCode);
    const stage = kind ? findStage(kind.stageCode) : undefined;
    if (!kind || !stage) {
      throw new DomainError('VALIDATION_ERROR', `评审任务「${task.name}」的模板不是评审种类`);
    }
    const year = new Date().getFullYear();
    const reviewCode = formatReviewCode(year, await tx.reviews.allocateReviewCodeSeq(year));
    const reviewId = crypto.randomUUID();
    await tx.reviews.createReview({
      id: reviewId,
      reviewCode,
      title: normalizeReviewTitle(task.name),
      kindCode: kind.kindCode,
      stageCode: stage.stageCode,
      taskId: task.id,
      derivedFromReviewId: null,
      reviewModelId: task.reviewModelId,
      materials: [],
      createdBy: actorId,
    });
    if (task.rubricId) {
      const source = await tx.rubrics.findInitialBaseline(task.rubricId);
      if (source) {
        const review = (await tx.reviews.findReviewById(reviewId))!;
        await copyIntoReviewBaseline(tx, review, source, actorId);
      }
    }
    out.push({ taskId: task.id, reviewId, reviewCode });
  }
  return out;
}

/** 为项目建立评审项：阶段取自评审，标题沿用评审标题，评分模型取评审基线 */
export async function createReviewItem(
  tx: RepositoryBundle,
  params: {
    review: Review;
    baseline: RubricBaseline | undefined;
    projectId: string;
    actorId: string;
  },
): Promise<string> {
  const { review, baseline, projectId, actorId } = params;
  const stage = findStage(review.stageCode);
  if (!stage) throw new DomainError('VALIDATION_ERROR', `评审所属环节 ${review.stageCode} 不存在`);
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
  });
  return activityId;
}

/**
 * 项目加入评审任务（新建任务、新项目加入、放回）后，为评审加评审项。
 * 项目集变了，评审任务随之变化，评审开评后也照加，新的评审项待分派；
 * 评审已关闭的，回到进行中，新加入的项目继续评审。
 */
export async function addProjectsToTaskReview(
  tx: RepositoryBundle,
  task: Pick<Task, 'id' | 'taskKind'>,
  projectIds: readonly string[],
  actorId: string,
): Promise<void> {
  if (task.taskKind !== 'REVIEW' || projectIds.length === 0) return;
  const review = await tx.reviews.findReviewByTaskId(task.id);
  if (!review) return;
  const items = await tx.activities.listActivitiesByReview(review.id);
  const have = new Set(items.map((i) => i.projectId));
  const baseline = await tx.rubrics.findReviewBaseline(review.id);
  let added = 0;
  for (const projectId of projectIds) {
    if (have.has(projectId)) continue;
    await createReviewItem(tx, { review, baseline, projectId, actorId });
    added += 1;
  }
  if (added > 0 && review.status === 'CLOSED') {
    await tx.reviews.updateReview(review.id, { status: 'IN_PROGRESS' });
  }
}

/** 评审项被同一项目里的活动依赖时不能删除 */
export async function assertNoDependents(
  tx: RepositoryBundle,
  item: Activity,
  action: string,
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

/** 项目移出评审任务前：评审项已开评的不能移出；可以移出时删去评审项与分派 */
export async function removeProjectFromTaskReview(
  tx: RepositoryBundle,
  task: Pick<Task, 'id' | 'taskKind'>,
  projectId: string,
): Promise<void> {
  if (task.taskKind !== 'REVIEW') return;
  const review = await tx.reviews.findReviewByTaskId(task.id);
  if (!review) return;
  const item = (await tx.activities.listActivitiesByReview(review.id)).find(
    (a) => a.projectId === projectId,
  );
  if (!item) return;
  if (hasReviewItemStarted(await tx.executions.listExecutionsByActivity(item.id))) {
    throw new DomainError('INVALID_STATE_TRANSITION', `本项目在评审中已开评，不能移出`);
  }
  await assertNoDependents(tx, item, '移出项目');
  await tx.activities.deleteUnstartedActivity(item.id);
  await detachProjectsFromReviewTasks(tx, review.id, [projectId]);
}

/** 废弃评审任务前：评审须在筹备中，删去评审项、分派与评审本身（评审基线随之删除） */
export async function deleteReviewsOfTasks(
  tx: RepositoryBundle,
  tasks: readonly Pick<Task, 'id' | 'taskKind' | 'name'>[],
): Promise<Array<{ reviewId: string; reviewCode: string }>> {
  const out: Array<{ reviewId: string; reviewCode: string }> = [];
  for (const task of tasks) {
    if (task.taskKind !== 'REVIEW') continue;
    const review = await tx.reviews.findReviewByTaskId(task.id);
    if (!review) continue;
    if (review.status !== 'PLANNING') {
      throw new DomainError('INVALID_STATE_TRANSITION', `「${task.name}」的评审已开评，不能废弃`);
    }
    const items = await tx.activities.listActivitiesByReview(review.id);
    for (const item of items) await assertNoDependents(tx, item, '废弃任务');
    await tx.reviewAssignments.deleteTasksBySource('REVIEW', review.id);
    for (const item of items) await tx.activities.deleteUnstartedActivity(item.id);
    await tx.reviews.deleteReview(review.id);
    out.push({ reviewId: review.id, reviewCode: review.reviewCode });
  }
  return out;
}

/** 评审改名：评审项标题沿用评审标题，只同步没有单独改过的评审项 */
export async function renameReview(tx: RepositoryBundle, review: Review, title: string) {
  if (title === review.title) return;
  await tx.reviews.updateReview(review.id, { title });
  for (const item of await tx.activities.listActivitiesByReview(review.id)) {
    if (item.title === review.title) await tx.activities.updateActivity(item.id, { title });
  }
}

/**
 * 改选评审的评分模型：把所选基线复制进评审基线（修订号加一、确认失效），须在开评前；
 * 先解绑原先绑定在本评审上的评分模型，再把再评规则、筹备中的执行同步到新内容。
 */
export async function reselectReviewRubric(
  tx: RepositoryBundle,
  review: Review,
  source: RubricBaseline,
  actorId: string,
) {
  assertReviewRubricEditable(review);
  const unboundRubricIds = await tx.rubrics.unbindReview(review.id);
  const baseline = await copyIntoReviewBaseline(tx, review, source, actorId);
  const { clearedObjectiveItemIds } = await syncReviewRubricToItems(tx, review, baseline);
  return { baseline, unboundRubricIds, clearedObjectiveItemIds };
}

/** 评审任务改名、改评审模型与评分模型后同步到评审；评分模型选用它的初始基线 */
export async function syncTaskToReview(
  tx: RepositoryBundle,
  task: Task,
  patch: { name?: string; reviewModelId?: string | null; rubricId?: string | null },
  actorId: string,
): Promise<void> {
  if (task.taskKind !== 'REVIEW') return;
  const review = await tx.reviews.findReviewByTaskId(task.id);
  if (!review) return;
  if (patch.name !== undefined) await renameReview(tx, review, normalizeReviewTitle(patch.name));
  if (patch.reviewModelId !== undefined && patch.reviewModelId !== review.reviewModelId) {
    assertReviewModelChangeable(review);
    await tx.reviews.updateReview(review.id, { reviewModelId: patch.reviewModelId });
  }
  if (patch.rubricId === undefined || patch.rubricId === task.rubricId) return;
  if (!patch.rubricId) {
    if (await tx.rubrics.findReviewBaseline(review.id)) {
      throw new DomainError('VALIDATION_ERROR', '评审已有评分模型，不能清空，可以改选其他评分模型');
    }
    return;
  }
  const source = await tx.rubrics.findInitialBaseline(patch.rubricId);
  if (!source) throw new DomainError('VALIDATION_ERROR', '所选评分模型还没有初始基线');
  await reselectReviewRubric(tx, review, source, actorId);
}

/** 评审开评后，所属的评审任务记为已开始 */
export async function markReviewTaskStarted(tx: RepositoryBundle, review: Review): Promise<void> {
  if (!review.taskId) return;
  const task = await tx.tasks.findTask(review.taskId);
  if (task && !task.startedAt) await tx.tasks.setTaskStartedAt(task.id, new Date().toISOString());
}

const earliest = (values: readonly (string | null | undefined)[]): string | null =>
  values.reduce<string | null>((a, b) => (b && (!a || b < a) ? b : a), null);

/** 读出一个项目集里各评审任务的评审事实，供推出专家与系统的元任务 */
export async function loadReviewFacts(
  repos: RepositoryBundle,
  projectSetId: string,
): Promise<Array<ReviewTaskFacts & { experts: Array<{ userId: string; projectIds: string[] }> }>> {
  const reviews = (await repos.reviews.listReviewsByProjectSet(projectSetId)).filter(
    (r) => r.taskId,
  );
  if (reviews.length === 0) return [];
  const itemsByReview = new Map<string, Activity[]>();
  for (const r of reviews)
    itemsByReview.set(r.id, await repos.activities.listActivitiesByReview(r.id));
  const allItems = [...itemsByReview.values()].flat();
  const executions = await repos.executions.listExecutionSummariesByActivityIds(
    allItems.map((a) => a.id),
  );
  const execById = new Map(executions.map((e) => [e.id, e]));
  const execByActivity = groupBy(executions, (e) => e.activityId);
  const scoring = executions.filter((e) => e.lifecycleStatus === 'SCORING').map((e) => e.id);
  const [assigned, submitted] = await Promise.all([
    repos.executions.listActiveAssignmentsByExecutionIds(scoring),
    repos.executions.listSubmissionsByExecutionIds(scoring),
  ]);
  const assignedBy = groupBy(assigned, (a) => a.executionId);
  const confirmations = validConfirmationsByExecution(
    executions.filter((e) => e.lifecycleStatus === 'COMPLETED'),
  );
  const submittedBy = groupBy(submitted, (s) => s.executionId);
  const scheduled = (
    await repos.reviewSessions.listItemsByActivities(allItems.map((a) => a.id))
  ).filter((i) => !i.cancelledAt);
  const sessions = await repos.reviewSessions.listSessionsByIds([
    ...new Set(scheduled.map((i) => i.sessionId)),
  ]);
  const noticeOf = new Map(sessions.map((s) => [s.id, s.noticeSentAt]));
  const noticedAt = (activityId: string) =>
    earliest(
      scheduled
        .filter((i) => i.activityId === activityId)
        .map((i) => noticeOf.get(i.sessionId) ?? null)
        .filter((at): at is string => !!at),
    );

  const out: Array<ReviewTaskFacts & { experts: Array<{ userId: string; projectIds: string[] }> }> =
    [];
  for (const review of reviews) {
    const items = itemsByReview.get(review.id) ?? [];
    const [dispatch, baseline] = await Promise.all([
      repos.reviewAssignments.listTasks({
        sourceType: 'REVIEW',
        sourceId: review.id,
        statuses: ACTIVE_TASK_STATUSES,
      }),
      repos.rubrics.findReviewBaseline(review.id),
    ]);
    const opened = items.flatMap((i) =>
      (execByActivity.get(i.id) ?? []).filter((e) => e.lifecycleStatus !== 'PREPARING'),
    );
    out.push({
      taskId: review.taskId!,
      reviewId: review.id,
      expertsAssignedAt: earliest(dispatch.map((d) => d.createdAt)),
      rubricConfirmedAt:
        baseline && baseline.confirmedRevision === baseline.revision ? baseline.confirmedAt : null,
      openedAt:
        review.status === 'PLANNING'
          ? null
          : (earliest(opened.map((e) => e.createdAt)) ?? review.updatedAt),
      items: items.map((item) => {
        const cur = item.currentExecutionId ? execById.get(item.currentExecutionId) : undefined;
        const none = {
          projectId: item.projectId,
          scoringDoneAt: null,
          scoredAt: null,
          noticedAt: noticedAt(item.id),
        };
        if (!cur || cur.isRevoked) return { ...none, confirmedAt: null };
        if (cur.lifecycleStatus === 'COMPLETED') {
          const at = cur.completedAt ?? cur.updatedAt;
          return {
            ...none,
            scoringDoneAt: at,
            scoredAt: at,
            confirmedAt: confirmations.get(cur.id)?.registeredAt ?? null,
          };
        }
        if (cur.lifecycleStatus === 'SCORING') {
          const experts = assignedBy.get(cur.id) ?? [];
          const subs = submittedBy.get(cur.id) ?? [];
          const done =
            experts.length > 0 && experts.every((a) => subs.some((s) => s.expertId === a.userId));
          const at = done
            ? subs
                .map((s) => s.submittedAt)
                .sort()
                .at(-1)!
            : null;
          return { ...none, scoringDoneAt: at, confirmedAt: null };
        }
        return { ...none, confirmedAt: null };
      }),
      experts: dispatch.map((d) => ({ userId: d.assigneeId, projectIds: d.projectIds })),
    });
  }
  return out;
}

/** 项目终止时（研发中止/未立项）：作废准备中的评审轮次，关闭未终结评审项并取消待开评日程 */
export async function closeOpenReviewItems(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  projectId: string,
  reason = '研发中止',
): Promise<{ closed: number; voided: number }> {
  let closed = 0;
  let voided = 0;
  for (const peek of await tx.activities.listActivitiesByProject(projectId)) {
    if (peek.activityType !== 'REVIEW' || isTerminalReviewItemStatus(peek.status)) continue;
    const { activity, review } = await lockActivityChain(tx, peek.id);
    const rule = await loadItemRule(tx, review);
    let executions = await tx.executions.listExecutionsByActivity(activity.id);
    const preparing = executions.find((e) => !e.isRevoked && e.lifecycleStatus === 'PREPARING');
    if (preparing) {
      const plan = planRevokeOrAbortExecution({
        target: preparing,
        allExecutions: executions,
        rule,
        reason,
      });
      await tx.executions.revokeOrAbortExecution(preparing.id, {
        lifecycleStatus: plan.lifecycleStatus,
        outcome: plan.outcome,
        revokedBy: ctx.actor.id,
        reason,
        submittedExpertCount: 0,
        overallScore: { abortedBeforeCompletion: true, items: [] },
      });
      voided += 1;
      executions = await tx.executions.listExecutionsByActivity(activity.id);
    }
    const projected = projectReviewActivityState(executions, rule);
    if (isTerminalReviewItemStatus(projected.status)) {
      await tx.activities.updateActivityProjection(
        activity.id,
        projected.status,
        projected.currentExecutionId,
      );
    } else {
      await tx.activities.updateActivityProjection(
        activity.id,
        'CLOSED',
        projected.currentExecutionId,
      );
      closed += 1;
    }
    await cancelOpenItemsForActivities(tx, ctx.actor.id, [activity.id], reason);
    if (review) await refreshReviewTaskStatuses(tx, review.id);
  }
  return { closed, voided };
}
