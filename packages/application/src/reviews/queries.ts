/**
 * 评审的查看：评审列表与评审详情（含所属的评审任务、评审项、执行与分派概况）。
 */
import { hasReviewItemStarted } from '../../../domain/src/review/reviews.ts';
import type { ReviewStatus } from '../../../domain/src/review/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { isBaselineConfirmed } from '../../../domain/src/review/rubric-model.ts';
import type { QueryInput, UseCaseContext } from '../context.ts';
import { loadReview } from '../review-shared.ts';
import { groupBy, listActiveReviewTasks } from '../assignments/review-tasks.ts';
import { STAGES } from '../../../domain/src/research/stages.ts';
import { effectiveReviewRule } from '../../../domain/src/review/review-rules.ts';
import { validConfirmationsByExecution } from '../review-confirmations.ts';

const REVIEW_STATUSES: ReadonlySet<string> = new Set(['PLANNING', 'IN_PROGRESS', 'CLOSED']);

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
    projectSetId: q.projectSetId || undefined,
  });
  return { reviews };
}

export async function getReview(ctx: UseCaseContext, input: { reviewId: string }) {
  const { repos } = ctx;
  const review = await loadReview(repos, String(input.reviewId));
  const [kind, baseline, items, stages, projectSets, derivedFrom, task, expertGroup] =
    await Promise.all([
      repos.reviewKinds.findReviewKind(review.kindCode),
      repos.rubrics.findReviewBaseline(review.id),
      repos.activities.listActivitiesByReview(review.id),
      Promise.resolve(STAGES),
      repos.projectSets.listProjectSets(),
      review.derivedFromReviewId
        ? repos.reviews.findReviewById(review.derivedFromReviewId)
        : undefined,
      review.taskId ? repos.tasks.findTask(review.taskId) : undefined,
      review.expertGroupId
        ? repos.expertGroups.findExpertGroupById(review.expertGroupId)
        : undefined,
    ]);
  const projectSetNames = new Map(projectSets.map((b) => [b.id, b.name]));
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
  const confirmations = await validConfirmationsByExecution(
    repos,
    executionList.map((e) => e.id),
  );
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
            projectSetName: project.projectSetId
              ? (projectSetNames.get(project.projectSetId) ?? null)
              : null,
          }
        : null,
      executionCount: executions.filter((e) => !e.isRevoked).length,
      started,
      // 评审项的专家来自评审任务；未开评且人数不足的需要（重新）分派。
      assignees,
      needsDispatch: !started && assignees.length < expectedPerProject,
      currentExecution: current
        ? {
            id: current.id,
            depth: current.depth,
            lifecycleStatus: current.lifecycleStatus,
            outcome: current.outcome ?? null,
            finalScore: current.finalScore ?? null,
            /** 这一次的评审确认（含更正后的那一条）；已出分还没有确认的为 null */
            confirmation: confirmations.get(current.id) ?? null,
          }
        : null,
    };
  });

  const rule = effectiveReviewRule(
    review,
    review.reviewModelId
      ? await repos.reviewModels.findReviewModelById(review.reviewModelId)
      : undefined,
  );

  return {
    review,
    // 所属的评审任务：范围在任务上调整
    task: task
      ? {
          id: task.id,
          name: task.name,
          projectSetId: task.projectSetId,
          projectSetName: projectSetNames.get(task.projectSetId) ?? null,
        }
      : null,
    kind: kind ? { kindCode: kind.kindCode, name: kind.name } : null,
    stageName: stages.find((s) => s.stageCode === review.stageCode)?.name ?? null,
    rubricMeta: baseline
      ? {
          baselineId: baseline.id,
          rubricId: baseline.rubricId,
          code: baseline.code,
          name: baseline.name,
          revision: baseline.revision,
          frozen: !!baseline.frozenAt,
          confirmed: isBaselineConfirmed(baseline),
        }
      : null,
    derivedFrom: derivedFrom
      ? { id: derivedFrom.id, reviewCode: derivedFrom.reviewCode, title: derivedFrom.title }
      : null,
    /** 评审现在适用的评审规则（开评前按所选评审模型的当前内容，开评后为记下的那一份） */
    reviewRule: rule ? { ...rule, frozen: !!review.reviewRule } : null,
    expertGroup: expertGroup
      ? {
          id: expertGroup.id,
          name: expertGroup.name,
          isActive: expertGroup.isActive,
          memberCount: expertGroup.memberIds.length,
        }
      : null,
    items: itemViews,
    dispatch: {
      params: review.dispatchParams,
      taskCount: tasks.length,
      needsDispatchCount: itemViews.filter((i) => i.needsDispatch).length,
    },
    /** 已出分、还没有评审确认的评审项数 */
    unconfirmedCount: itemViews.filter(
      (i) =>
        i.currentExecution?.lifecycleStatus === 'COMPLETED' && !i.currentExecution.confirmation,
    ).length,
  };
}
