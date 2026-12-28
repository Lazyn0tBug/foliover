/**
 * 结束评审执行：完成（汇总出分、推进评审状态），以及撤回或中止。
 */
import crypto from 'node:crypto';
import {
  completeReviewExecution,
  planRevokeOrAbortExecution,
} from '../../../domain/src/review/execution/finish.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { defaultRetryPolicy } from '../review-shared.ts';
import type { UseCaseContext, ReqBody } from '../context.ts';
import { refreshReviewTaskStatuses } from '../assignments/review-tasks.ts';
import { findItemReview, lockExecutionChain } from '../reviews/locks.ts';
import { resumeReviewAfterRevoke } from '../reviews/lifecycle.ts';
import { actorRoleOf } from '../../../domain/src/common/permissions.ts';

export async function completeExecution(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'completeExecution'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const body = input.body;
  const summaryComment =
    typeof body.summaryComment === 'string' && body.summaryComment.trim()
      ? body.summaryComment.trim()
      : null;

  const completed = await repos.runInTx(async (tx) => {
    const { exec, activity } = await lockExecutionChain(tx, execId);
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

    const [spec, allExecutions, assignments, submissions, objectiveValues] = await Promise.all([
      tx.executions.findReviewSpec(exec.activityId),
      tx.executions.listExecutionsByActivity(exec.activityId),
      tx.executions.listExecutionAssignments(execId),
      tx.executions.listExecutionSubmissions(execId),
      tx.executions.listExecutionObjectiveValues(execId),
    ]);

    const retryPolicy = spec?.retryPolicy ?? defaultRetryPolicy();
    const plan = completeReviewExecution({
      execution: exec,
      allExecutions,
      retryPolicy,
      assignments,
      submissions,
      objectiveValues,
    });
    const overall = plan.overallScore;

    await tx.executions.completeExecution(execId, {
      submittedExpertCount: plan.submittedExpertCount,
      overallScore: overall,
      summaryComment,
      completedBy: actor.id,
    });

    await tx.activities.updateActivityProjection(
      activity.id,
      plan.projectedActivityState.status,
      plan.projectedActivityState.currentExecutionId,
    );
    if (activity.reviewId) await refreshReviewTaskStatuses(tx, activity.reviewId);

    for (const uid of await tx.projects.getProjectMemberIds(project.id)) {
      await tx.notifications.insertNotification({
        id: crypto.randomUUID(),
        recipientId: uid,
        category: 'EXECUTION_COMPLETED',
        title: `评审结果已出：${project.name} · ${activity.title}（${overall.outcome === 'PASSED' ? '通过' : '未通过'}）`,
        content:
          overall.finalScore !== null
            ? `最终得分 ${overall.finalScore}，结论：${overall.outcome}`
            : `通过项结论：${overall.outcome}`,
        targetUrl: `/executions/${execId}/result`,
        refEntityId: execId,
      });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'EXECUTION_COMPLETED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      diffSnapshot: {
        activityId: activity.id,
        outcome: plan.outcome,
        finalScore: overall.finalScore,
        failedPassItemIds: overall.failedPassItemIds,
        projectedActivityStatus: plan.projectedActivityState.status,
      },
      clientIp: clientIp,
    });

    return {
      execution: (await tx.executions.findExecutionById(execId))!,
      overallScore: overall,
      activityStatus: plan.projectedActivityState.status,
    };
  });

  return completed;
}

export async function revokeExecution(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'reason'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const body = input.body;
  const reason = String(body.reason ?? '').trim();

  const revoked = await repos.runInTx(async (tx) => {
    // 先锁评审：撤回可能让已关闭的评审回到进行中，须与关闭评审互斥。
    const { exec, activity } = await lockExecutionChain(tx, execId);
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

    // 评审关闭后不重新开放；唯一的例外是废止某个评审项的结果，该项随之继续评审。
    const review = await findItemReview(tx, activity);

    const [spec, allExecutions, assignments] = await Promise.all([
      tx.executions.findReviewSpec(exec.activityId),
      tx.executions.listExecutionsByActivity(exec.activityId),
      tx.executions.listExecutionAssignments(execId),
    ]);

    const retryPolicy = spec?.retryPolicy ?? defaultRetryPolicy();
    const plan = planRevokeOrAbortExecution({
      target: exec,
      allExecutions,
      retryPolicy,
      reason,
    });

    await tx.executions.revokeOrAbortExecution(execId, {
      lifecycleStatus: plan.lifecycleStatus,
      outcome: plan.outcome,
      revokedBy: actor.id,
      reason,
      submittedExpertCount:
        plan.mode === 'ABORT_AND_REVOKE' ? plan.submittedExpertCount : undefined,
      overallScore: plan.mode === 'ABORT_AND_REVOKE' ? plan.overallScore : undefined,
    });

    await tx.activities.updateActivityProjection(
      activity.id,
      plan.projectedActivityState.status,
      plan.projectedActivityState.currentExecutionId,
    );
    const reviewResumed = review
      ? await resumeReviewAfterRevoke(tx, review, plan.projectedActivityState.status)
      : false;
    if (review) await refreshReviewTaskStatuses(tx, review.id);

    const recipientSet = new Set<string>([
      ...(await tx.projects.getProjectMemberIds(project.id)),
      ...assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
    ]);
    for (const uid of recipientSet) {
      await tx.notifications.insertNotification({
        id: crypto.randomUUID(),
        recipientId: uid,
        category: 'EXECUTION_REVOKED',
        title: `评审已撤回作废：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
        content: `原因：${reason}（不消耗再评次数，可基于父节点重新发起）`,
        targetUrl: `/activities/${activity.id}`,
        refEntityId: execId,
      });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'EXECUTION_REVOKED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      reason,
      diffSnapshot: {
        mode: plan.mode,
        activityId: activity.id,
        projectedActivityStatus: plan.projectedActivityState.status,
        newCurrentExecutionId: plan.projectedActivityState.currentExecutionId,
        ...(reviewResumed ? { reviewResumedId: review?.id } : {}),
      },
      clientIp: clientIp,
    });

    return {
      execution: (await tx.executions.findExecutionById(execId))!,
      mode: plan.mode,
      projectedActivityState: plan.projectedActivityState,
    };
  });

  return revoked;
}
