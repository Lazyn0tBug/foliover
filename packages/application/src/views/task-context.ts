/**
 * 任务上下文语义读模型（DOC-10 §6.1）：
 * 一次返回任务所属项目集与环节、同环节兄弟任务（供面包屑横跳）、前置任务、办理步骤、
 * 挂载执行器摘要以及可查询的阻塞项（blockers）。
 */
import { DomainError } from '../../../domain/src/common/errors.ts';
import { isScoreBlind } from '../../../domain/src/common/permissions.ts';
import {
  evaluateReviewStartReadiness,
  type ReadinessBlocker,
} from '../../../domain/src/review/readiness.ts';
import { resolveItemExpertIds } from '../assignments/review-tasks.ts';
import type { UseCaseContext } from '../context.ts';

export async function getTaskContext(ctx: UseCaseContext, input: { taskId: string }) {
  const { repos, actor } = ctx;
  if (isScoreBlind(actor)) {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看研发任务上下文');
  }

  const task = await repos.tasks.findTask(String(input.taskId));
  if (!task) throw new DomainError('NOT_FOUND', '任务不存在');

  const [projectSet, allTasks, allMetaTasks, allProgress, allItems] = await Promise.all([
    repos.projectSets.findProjectSetById(task.projectSetId),
    repos.tasks.listTasks(task.projectSetId),
    repos.tasks.listMetaTasks(task.projectSetId),
    repos.tasks.listMetaTaskProgress(task.projectSetId),
    repos.tasks.listTaskItems(task.projectSetId),
  ]);

  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const parentStage = task.parentId ? byId.get(task.parentId) : undefined;
  const siblingTasks = allTasks
    .filter((t) => t.parentId === task.parentId && t.taskKind !== 'MANAGEMENT')
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((t) => ({
      id: t.id,
      name: t.name,
      taskKind: t.taskKind,
      startedAt: t.startedAt,
    }));

  const predecessors = task.predecessorIds
    .map((pid) => byId.get(pid))
    .filter((t): t is NonNullable<typeof t> => Boolean(t))
    .map((t) => {
      const pItems = allItems.filter((i) => i.taskId === t.id && !i.removedAt);
      const completed = pItems.filter((i) => i.completedAt).length;
      return {
        id: t.id,
        name: t.name,
        total: pItems.length,
        completed,
        satisfied: pItems.length > 0 && completed === pItems.length,
      };
    });

  const taskItems = allItems.filter((i) => i.taskId === task.id && !i.removedAt);
  const completedCount = taskItems.filter((i) => i.completedAt).length;

  const doneMetaIds = new Set(allProgress.map((p) => p.metaTaskId));
  const steps = allMetaTasks
    .filter((m) => m.taskId === task.id)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((m) => ({
      id: m.id,
      name: m.name,
      actor: m.actor,
      phase: m.phase,
      done: doneMetaIds.has(m.id),
    }));

  const blockers: ReadinessBlocker[] = [];
  let executorSummary: {
    type: 'REVIEW' | 'CHECK' | 'AFFAIR';
    reviewId?: string;
    reviewCode?: string;
    reviewStatus?: string;
    roundCount?: number;
    unconfirmedRoundCount?: number;
  } = { type: 'AFFAIR' };

  if (task.taskKind === 'REVIEW') {
    const review = await repos.reviews.findReviewByTaskId(task.id);
    if (review) {
      const [reviewModel, baseline, reviewItems, sessions] = await Promise.all([
        review.reviewModelId
          ? repos.reviewModels.findReviewModelById(review.reviewModelId)
          : undefined,
        repos.rubrics.findReviewBaseline(review.id),
        repos.activities.listActivitiesByReview(review.id),
        repos.reviewSessions.listSessionsByReview(review.id),
      ]);
      const sessionItems =
        sessions.length > 0
          ? await repos.reviewSessions.listItemsBySessions(sessions.map((s) => s.id))
          : [];
      const openScheduledItemIds = new Set(
        sessionItems.filter((si) => !si.cancelledAt && !si.executionId).map((si) => si.activityId),
      );
      const firstUnstarted = reviewItems.find((a) => a.status === 'PENDING');
      if (firstUnstarted) {
        const experts = await resolveItemExpertIds(repos, review.id, firstUnstarted.projectId);
        const evalRes = evaluateReviewStartReadiness({
          reviewStatus: review.status,
          hasReviewModel: Boolean(review.reviewModelId),
          reviewModelActive: reviewModel?.isActive ?? false,
          hasBaseline: Boolean(baseline),
          baselineConfirmed: Boolean(baseline?.confirmedAt),
          expertCount: experts.length,
          hasOpenSchedule: openScheduledItemIds.has(firstUnstarted.id),
        });
        blockers.push(...evalRes.blockers);
      }
      executorSummary = {
        type: 'REVIEW',
        reviewId: review.id,
        reviewCode: review.reviewCode,
        reviewStatus: review.status,
      };
    }
  } else if (task.taskKind === 'CHECK') {
    const rounds = await repos.checks.listRoundsByTask(task.id);
    const unconfirmed = rounds.filter((r) => !r.confirmedAt).length;
    executorSummary = {
      type: 'CHECK',
      roundCount: rounds.length,
      unconfirmedRoundCount: unconfirmed,
    };
  }

  const downstream = allTasks
    .filter((t) => t.predecessorIds.includes(task.id))
    .map((t) => ({ id: t.id, name: t.name, taskKind: t.taskKind }));

  return {
    breadcrumb: {
      projectSet: projectSet
        ? { id: projectSet.id, code: projectSet.code, name: projectSet.name }
        : null,
      stage: parentStage ? { id: parentStage.id, name: parentStage.name } : null,
      siblingTasks,
    },
    task: {
      id: task.id,
      name: task.name,
      taskKind: task.taskKind,
      checkKind: task.checkKind,
      isRequired: task.isRequired,
      startedAt: task.startedAt,
      totalProjects: taskItems.length,
      completedProjects: completedCount,
    },
    predecessors,
    steps,
    executorSummary,
    blockers,
    downstream,
  };
}
