/**
 * 结束评审执行：完成（汇总出分、推进评审状态），以及作废。
 */
import {
  completeReviewExecution,
  planRevokeOrAbortExecution,
} from '../../../domain/src/review/execution/finish.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { loadItemRule } from '../review-rule.ts';
import type { UseCaseContext, ReqBody } from '../context.ts';
import { emitWorkflowFact } from '../workflow-fact.ts';
import { refreshReviewTaskStatuses } from '../assignments/review-tasks.ts';
import { findItemReview, lockExecutionChain } from '../reviews/locks.ts';
import { resumeReviewAfterRevoke } from '../reviews/lifecycle.ts';

export async function completeExecution(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'completeExecution'> },
) {
  const { repos, actor } = ctx;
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

    const [allExecutions, assignments, submissions, objectiveValues] = await Promise.all([
      tx.executions.listExecutionsByActivity(exec.activityId),
      tx.executions.listExecutionAssignments(execId),
      tx.executions.listExecutionSubmissions(execId),
      tx.executions.listExecutionObjectiveValues(execId),
    ]);

    const rule = await loadItemRule(tx, await findItemReview(tx, activity));
    const plan = completeReviewExecution({
      execution: exec,
      allExecutions,
      rule,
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

    // 项目人员在评审确认后才收到通知、看到结果（review-confirmations.ts）
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'completeReviewRound',
      objectType: 'ReviewRound',
      objectId: execId,
      action: 'EXECUTION_COMPLETED',
      targetType: 'REVIEW_EXECUTION',
      coordinates: {
        projectSetId: project.projectSetId,
        projectId: project.id,
      },
      publicFact: {
        activityId: activity.id,
        reviewId: activity.reviewId ?? null,
        projectedActivityStatus: plan.projectedActivityState.status,
      },
      sensitiveFact: {
        outcome: plan.outcome,
        finalScore: overall.finalScore,
        failedPassItemIds: overall.failedPassItemIds,
      },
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
  const { repos, actor } = ctx;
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

    const [allExecutions, assignments] = await Promise.all([
      tx.executions.listExecutionsByActivity(exec.activityId),
      tx.executions.listExecutionAssignments(execId),
    ]);

    const rule = await loadItemRule(tx, review);
    const plan = planRevokeOrAbortExecution({
      target: exec,
      allExecutions,
      rule,
      reason,
    });

    await tx.executions.revokeOrAbortExecution(execId, {
      lifecycleStatus: plan.lifecycleStatus,
      outcome: plan.outcome,
      revokedBy: actor.id,
      reason,
      submittedExpertCount: plan.mode === 'VOID_PREPARING' ? plan.submittedExpertCount : undefined,
      overallScore: plan.mode === 'VOID_PREPARING' ? plan.overallScore : undefined,
    });

    // 项目登记研发中止后关闭的评审项，作废其中一次仍保持关闭
    const itemStatus = activity.status === 'CLOSED' ? 'CLOSED' : plan.projectedActivityState.status;
    await tx.activities.updateActivityProjection(
      activity.id,
      itemStatus,
      plan.projectedActivityState.currentExecutionId,
    );
    const reviewResumed = review ? await resumeReviewAfterRevoke(tx, review, itemStatus) : false;
    if (review) await refreshReviewTaskStatuses(tx, review.id);

    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'revokeReviewRound',
      objectType: 'ReviewRound',
      objectId: execId,
      action: 'EXECUTION_REVOKED',
      targetType: 'REVIEW_EXECUTION',
      coordinates: {
        projectSetId: project.projectSetId,
        projectId: project.id,
      },
      reason,
      publicFact: {
        mode: plan.mode,
        activityId: activity.id,
        projectedActivityStatus: plan.projectedActivityState.status,
        newCurrentExecutionId: plan.projectedActivityState.currentExecutionId,
        ...(reviewResumed ? { reviewResumedId: review?.id } : {}),
      },
      notify: {
        eventType: 'REVIEW_ROUND_REVOKED',
        recipientIds: [
          ...(await tx.projects.getProjectMemberIds(project.id)),
          ...assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
        ],
        includeActor: true,
        category: 'EXECUTION_REVOKED',
        title: `评审已作废：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
        content: `原因：${reason}（不占评审次数，可在上一次的基础上重新发起）`,
        targetUrl: `/activities/${activity.id}`,
        refEntityId: execId,
      },
    });

    return {
      execution: (await tx.executions.findExecutionById(execId))!,
      mode: plan.mode,
      projectedActivityState: plan.projectedActivityState,
    };
  });

  return revoked;
}
