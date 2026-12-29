import crypto from 'node:crypto';
import {
  hasReviewItemStarted,
  isTerminalReviewItemStatus,
} from '../../../domain/src/review/reviews.ts';
import type { Review, ReviewExecutionSummary } from '../../../domain/src/review/types.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import type { Activity } from '../../../domain/src/research/types.ts';
import { projectTaskStatus } from '../../../domain/src/review/assignments/dispatch.ts';
import type {
  ReviewAssignment,
  ReviewAssignmentStatus,
} from '../../../domain/src/review/assignments/types.ts';

/**
 * 评审任务的处理器（DOC-02 §3.3 评审分派；TaskTypeHandler 的 REVIEW 实现）：
 * 任务模块只认识项目与承办人，这里把“项目”翻译成该评审里的评审项，
 * 提供锁定判断（评审项已开评）、完成投影（评审项进入终态）与评审项的参与专家。
 */

export const ACTIVE_TASK_STATUSES: ReviewAssignmentStatus[] = ['OPEN', 'DONE'];

export interface ReviewItemState {
  projectId: string;
  activity: Activity;
  executions: ReviewExecutionSummary[];
  /** 已开评：任何执行离开了筹备中。 */
  started: boolean;
  /** 终态：通过，或未通过且不可再评。 */
  finished: boolean;
}

export async function loadReviewItemStates(
  repos: RepositoryBundle,
  reviewId: string,
): Promise<Map<string, ReviewItemState>> {
  const items = await repos.activities.listActivitiesByReview(reviewId);
  // 一次取回全部评审项的执行节点概要（不含快照），查询次数不随评审项数量增长。
  const executionsByActivity = groupBy(
    await repos.executions.listExecutionSummariesByActivityIds(items.map((a) => a.id)),
    (e) => e.activityId,
  );
  const states = new Map<string, ReviewItemState>();
  for (const activity of items) {
    const executions = executionsByActivity.get(activity.id) ?? [];
    states.set(activity.projectId, {
      projectId: activity.projectId,
      activity,
      executions,
      started: hasReviewItemStarted(executions),
      finished: isTerminalReviewItemStatus(activity.status),
    });
  }
  return states;
}

/** 按键分组，保持组内原有顺序。 */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = groups.get(k);
    if (list) list.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

export function startedProjectIds(states: ReadonlyMap<string, ReviewItemState>): Set<string> {
  return new Set([...states.values()].filter((s) => s.started).map((s) => s.projectId));
}

/** 评审下未取消的任务，按创建先后排列。 */
export async function listActiveReviewTasks(
  repos: RepositoryBundle,
  reviewId: string,
  projectId?: string,
): Promise<ReviewAssignment[]> {
  const tasks = await repos.reviewAssignments.listTasks({
    sourceType: 'REVIEW',
    sourceId: reviewId,
    projectId,
    statuses: ACTIVE_TASK_STATUSES,
  });
  return tasks.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** 评审项的参与专家：包含该项目的全部未取消评审任务的承办人。 */
export async function resolveItemExpertIds(
  repos: RepositoryBundle,
  reviewId: string,
  projectId: string,
): Promise<string[]> {
  const tasks = await listActiveReviewTasks(repos, reviewId, projectId);
  return [...new Set(tasks.map((t) => t.assigneeId))];
}

export function reviewTaskTitle(review: Pick<Review, 'reviewCode' | 'title'>): string {
  return `${review.reviewCode} ${review.title}`.slice(0, 128);
}

/** 评审项结果变化（出分、撤回）后，重算该评审下任务的完成状态。 */
export async function refreshReviewTaskStatuses(
  tx: RepositoryBundle,
  reviewId: string,
): Promise<void> {
  const states = await loadReviewItemStates(tx, reviewId);
  for (const task of await listActiveReviewTasks(tx, reviewId)) {
    const next = projectTaskStatus(
      task.status,
      task.projectIds.map((id) => states.get(id)?.finished ?? false),
    );
    if (next !== task.status) await tx.reviewAssignments.updateTask(task.id, { status: next });
  }
}

/** 把项目从任务里拿掉；任务空了就取消。 */
export async function removeProjectFromTask(
  tx: RepositoryBundle,
  task: ReviewAssignment,
  projectId: string,
): Promise<void> {
  const remaining = task.projectIds.filter((id) => id !== projectId);
  if (remaining.length === task.projectIds.length) return;
  await tx.reviewAssignments.setTaskProjects(task.id, remaining);
  if (remaining.length === 0)
    await tx.reviewAssignments.updateTask(task.id, { status: 'CANCELLED' });
}

/** 评审移出项目时，同步拿掉各任务里的该项目（移出的评审项尚未开评），再重算任务状态。 */
export async function detachProjectsFromReviewTasks(
  tx: RepositoryBundle,
  reviewId: string,
  projectIds: readonly string[],
): Promise<void> {
  if (projectIds.length === 0) return;
  const removed = new Set(projectIds);
  for (const task of await listActiveReviewTasks(tx, reviewId)) {
    if (!task.projectIds.some((id) => removed.has(id))) continue;
    const remaining = task.projectIds.filter((id) => !removed.has(id));
    await tx.reviewAssignments.setTaskProjects(task.id, remaining);
    if (remaining.length === 0)
      await tx.reviewAssignments.updateTask(task.id, { status: 'CANCELLED' });
  }
  // 剩下的项目可能都已结束，任务随之完成。
  await refreshReviewTaskStatuses(tx, reviewId);
}

/**
 * 执行中更换专家（DOC-01 §2.5.2）：把项目从原专家的任务移到新专家的任务，没有就新建。
 * 这是锁定任务唯一允许的调整。返回新专家承接该项目的任务 id。
 */
export async function moveProjectOnReplacement(
  tx: RepositoryBundle,
  params: {
    review: Review;
    projectId: string;
    oldUserId: string;
    newUserId: string;
    actorId: string;
  },
): Promise<string> {
  const { review, projectId, oldUserId, newUserId, actorId } = params;
  const tasks = await listActiveReviewTasks(tx, review.id);
  for (const task of tasks) {
    if (task.assigneeId === oldUserId && task.projectIds.includes(projectId)) {
      await removeProjectFromTask(tx, task, projectId);
    }
  }
  const existing = tasks.find((t) => t.assigneeId === newUserId);
  if (existing) {
    if (!existing.projectIds.includes(projectId)) {
      await tx.reviewAssignments.setTaskProjects(existing.id, [...existing.projectIds, projectId]);
    }
    if (existing.status === 'DONE')
      await tx.reviewAssignments.updateTask(existing.id, { status: 'OPEN' });
    return existing.id;
  }
  const taskId = crypto.randomUUID();
  await tx.reviewAssignments.createTask({
    id: taskId,
    taskType: 'REVIEW',
    title: reviewTaskTitle(review),
    assigneeId: newUserId,
    assigneeRole: 'EXPERT',
    sourceType: 'REVIEW',
    sourceId: review.id,
    projectIds: [projectId],
    createdBy: actorId,
  });
  return taskId;
}
