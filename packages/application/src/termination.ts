/**
 * 研发中止的登记与撤销（DOC-02 §6.1）：评审结果不决定结局，业务管理员根据评审意见与规则判断，
 * 决定中止的在项目上登记。登记后：筹备中的那一次作废，没有结论的评审项关闭，项目不再进入之后
 * 开始的任务（还没有开始的任务移出本项目）。撤销是对登记的更正，以上随之恢复。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import {
  planTermination,
  planTerminationRevocation,
} from '../../domain/src/research/termination.ts';
import { planRevokeOrAbortExecution } from '../../domain/src/review/execution/finish.ts';
import { projectReviewActivityState } from '../../domain/src/review/execution/state.ts';
import { isTerminalReviewItemStatus } from '../../domain/src/review/reviews.ts';
import { isContainerTask } from '../../domain/src/tasks/progress.ts';
import type { Confirmation } from '../../domain/src/tasks/confirmations.ts';
import { refreshReviewTaskStatuses } from './assignments/review-tasks.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { loadProjectProgress } from './projects.ts';
import { assertCanViewProject, uniqueIds } from './review-shared.ts';
import { cancelOpenItemsForActivities } from './review-sessions.ts';
import { loadProjectMaterials } from './review-confirmations.ts';
import { loadItemRule } from './review-rule.ts';
import { resumeReviewAfterRevoke } from './reviews/lifecycle.ts';
import { lockActivityChain } from './reviews/locks.ts';
import { addProjectsToTaskReview, removeProjectFromTaskReview } from './task-reviews.ts';

const TERMINATION_REASON = '研发中止';
const nowIso = () => new Date().toISOString();

async function lockProject(tx: RepositoryBundle, projectId: string) {
  const project = await tx.projects.findProjectByIdForUpdate(projectId);
  if (!project) throw new DomainError('NOT_FOUND', '项目不存在');
  return project;
}

/** 登记研发中止之后：作废筹备中的那一次，关闭没有结论的评审项 */
export async function closeOpenReviewItems(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  projectId: string,
  reason = TERMINATION_REASON,
) {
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
    // 还在等开评的日程随之取消（日程保留，用于计划与实际对照）。
    await cancelOpenItemsForActivities(tx, ctx.actor.id, [activity.id], reason);
    if (review) await refreshReviewTaskStatuses(tx, review.id);
  }
  return { closed, voided };
}

/** 撤销研发中止之后：关闭的评审项按其轮次重新推出状态 */
async function reopenClosedReviewItems(tx: RepositoryBundle, projectId: string) {
  let reopened = 0;
  for (const peek of await tx.activities.listActivitiesByProject(projectId)) {
    if (peek.activityType !== 'REVIEW' || peek.status !== 'CLOSED') continue;
    const { activity, review } = await lockActivityChain(tx, peek.id);
    const rule = await loadItemRule(tx, review);
    const projected = projectReviewActivityState(
      await tx.executions.listExecutionsByActivity(activity.id),
      rule,
    );
    await tx.activities.updateActivityProjection(
      activity.id,
      projected.status,
      projected.currentExecutionId,
    );
    if (review) {
      await resumeReviewAfterRevoke(tx, review, projected.status);
      await refreshReviewTaskStatuses(tx, review.id);
    }
    reopened += 1;
  }
  return reopened;
}

/** 还没有开始的任务移出本项目（撤销时放回），返回涉及的任务数 */
export async function moveOutOfUnstartedTasks(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  projectSetId: string,
  projectId: string,
  direction: 'OUT' | 'BACK',
  reason = TERMINATION_REASON,
): Promise<number> {
  const [tasks, items] = await Promise.all([
    tx.tasks.listTasks(projectSetId),
    tx.tasks.listTaskItems(projectSetId),
  ]);
  let count = 0;
  for (const task of tasks) {
    if (isContainerTask(task)) continue;
    const item = items.find((i) => i.taskId === task.id && i.projectId === projectId);
    if (!item) continue;
    if (direction === 'OUT') {
      if (task.startedAt || item.removedAt || item.completedAt) continue;
      await removeProjectFromTaskReview(tx, task, projectId);
      await tx.tasks.updateTaskItem(task.id, projectId, {
        removedAt: nowIso(),
        removedBy: ctx.actor.id,
        removedReason: reason,
      });
    } else {
      if (item.removedReason !== reason) continue;
      await addProjectsToTaskReview(tx, task, [projectId], ctx.actor.id);
      await tx.tasks.updateTaskItem(task.id, projectId, {
        removedAt: null,
        removedBy: null,
        removedReason: null,
      });
    }
    count += 1;
  }
  return count;
}

async function notifyMembers(
  tx: RepositoryBundle,
  projectId: string,
  category: 'PROJECT_SUSPENDED' | 'PROJECT_RESUMED',
  title: string,
  content: string,
) {
  for (const uid of await tx.projects.getProjectMemberIds(projectId)) {
    await tx.notifications.insertNotification({
      id: crypto.randomUUID(),
      recipientId: uid,
      category,
      title,
      content,
      targetUrl: `/projects/${projectId}`,
      refEntityId: projectId,
    });
  }
}

async function auditTermination(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  action: string,
  row: Confirmation,
  extra: Record<string, unknown>,
) {
  await tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: actorRoleOf(ctx.actor),
    action,
    targetType: 'PROJECT',
    targetId: row.projectId!,
    reason: row.note ?? undefined,
    diffSnapshot: {
      confirmationId: row.id,
      supersedesId: row.supersedesId,
      materials: row.materials,
      ...extra,
    },
    clientIp: ctx.clientIp,
  });
}

/** 登记研发中止 */
export async function registerTermination(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'registerTermination'> },
) {
  const projectId = String(input.projectId);
  const row = await ctx.repos.runInTx(async (tx) => {
    const project = await lockProject(tx, projectId);
    const [progressOf, allProjectConfirmations, activities, materials] = await Promise.all([
      loadProjectProgress(tx, [projectId]),
      tx.confirmations.listByTargets('PROJECT', [projectId]),
      tx.activities.listActivitiesByProject(projectId),
      loadProjectMaterials(tx, projectId, uniqueIds(input.body.materialIds)),
    ]);
    const existing = allProjectConfirmations.filter((r) => r.kind === 'RESEARCH_TERMINATION');
    const executions = await tx.executions.listExecutionSummariesByActivityIds(
      activities.map((a) => a.id),
    );
    const plan = planTermination({
      projectId,
      progress: progressOf(projectId),
      existing,
      hasScoring: executions.some((e) => !e.isRevoked && e.lifecycleStatus === 'SCORING'),
      reason: input.body.reason,
      materials,
    });
    const confirmation: Confirmation = {
      ...plan,
      id: crypto.randomUUID(),
      registeredBy: ctx.actor.id,
      registeredAt: nowIso(),
    };
    await tx.confirmations.insertConfirmation(confirmation);
    const effects = await closeOpenReviewItems(tx, ctx, projectId);
    const tasksLeft = project.projectSetId
      ? await moveOutOfUnstartedTasks(tx, ctx, project.projectSetId, projectId, 'OUT')
      : 0;
    await notifyMembers(
      tx,
      projectId,
      'PROJECT_SUSPENDED',
      `项目研发中止：${project.name}`,
      `原因：${confirmation.note}`,
    );
    await auditTermination(tx, ctx, 'RESEARCH_TERMINATED', confirmation, {
      ...effects,
      tasksLeft,
    });
    return confirmation;
  });
  return { confirmation: row };
}

/** 撤销研发中止（登记错了时更正），须写原因 */
export async function revokeTermination(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'revokeTermination'> },
) {
  const projectId = String(input.projectId);
  const row = await ctx.repos.runInTx(async (tx) => {
    const project = await lockProject(tx, projectId);
    const plan = planTerminationRevocation({
      projectId,
      existing: (await tx.confirmations.listByTargets('PROJECT', [projectId])).filter(
        (r) => r.kind === 'RESEARCH_TERMINATION',
      ),
      reason: input.body.reason,
    });
    const confirmation: Confirmation = {
      ...plan,
      id: crypto.randomUUID(),
      registeredBy: ctx.actor.id,
      registeredAt: nowIso(),
    };
    await tx.confirmations.insertConfirmation(confirmation);
    const reopened = await reopenClosedReviewItems(tx, projectId);
    const tasksBack = project.projectSetId
      ? await moveOutOfUnstartedTasks(tx, ctx, project.projectSetId, projectId, 'BACK')
      : 0;
    await notifyMembers(
      tx,
      projectId,
      'PROJECT_RESUMED',
      `项目撤销研发中止：${project.name}`,
      `原因：${confirmation.note}`,
    );
    await auditTermination(tx, ctx, 'RESEARCH_TERMINATION_REVOKED', confirmation, {
      reopened,
      tasksBack,
    });
    return confirmation;
  });
  return { confirmation: row };
}

/** 项目的研发中止登记（含已更正的），按登记时间排好；项目可见的人都能看 */
export async function listProjectTerminations(ctx: UseCaseContext, input: { projectId: string }) {
  const projectId = String(input.projectId);
  await assertCanViewProject(ctx.repos, ctx.actor, projectId);
  const rows = (await ctx.repos.confirmations.listByTargets('PROJECT', [projectId])).filter(
    (r) => r.kind === 'RESEARCH_TERMINATION',
  );
  const users = await ctx.repos.users.findUsersByIds([...new Set(rows.map((r) => r.registeredBy))]);
  const names = new Map(users.map((u) => [u.id, u.displayName]));
  const superseded = new Set(rows.map((r) => r.supersedesId).filter(Boolean));
  return {
    terminated: rows.some((r) => r.result === 'TERMINATED' && !superseded.has(r.id)),
    records: rows.map((r) => ({
      ...r,
      registeredByName: names.get(r.registeredBy) ?? null,
      superseded: superseded.has(r.id),
    })),
  };
}
