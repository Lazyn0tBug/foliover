/**
 * 打分中更换专家：作废原分配、建立新分配，并同步任务与项目归属。
 */
import crypto from 'node:crypto';
import { assertCanReplaceExecutionExpert } from '../../../domain/src/review/execution/replace-expert.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { UseCaseContext, ReqBody } from '../context.ts';
import { publishDomainEvent } from '../domain-events.ts';
import {
  moveProjectOnReplacement,
  refreshReviewTaskStatuses,
} from '../assignments/review-tasks.ts';
import { lockExecutionChain } from '../reviews/locks.ts';
import { loadItemRule } from '../review-rule.ts';
import { assertReviewBizAdminNoConflict } from '../role-conflicts.ts';
import { emitWorkflowFact } from '../workflow-fact.ts';

export async function replaceExecutionExpert(
  ctx: UseCaseContext,
  input: { execId: string; userId: string; body: ReqBody<'replaceExpert'> },
) {
  const { repos, actor } = ctx;
  const execId = String(input.execId);
  const oldUserId = String(input.userId);
  const body = input.body;
  const newUserId = String(body.newUserId ?? '').trim();
  const reason = String(body.reason ?? '').trim();

  if (!newUserId) {
    throw new DomainError('VALIDATION_ERROR', '请选择拟替换的新专家 newUserId');
  }

  await repos.runInTx(async (tx) => {
    // 统一加锁顺序：评审 → 评审项 → 执行节点，避免与分派、调整任务或关闭评审并发冲突。
    const { exec, activity, review } = await lockExecutionChain(tx, execId);
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');
    if (review) await assertReviewBizAdminNoConflict(tx, actor, review);

    const [assignments, oldSubmission, newExpert, rule] = await Promise.all([
      tx.executions.listExecutionAssignments(execId),
      tx.executions.findExecutionSubmission(execId, oldUserId),
      tx.users.findUserById(newUserId),
      loadItemRule(tx, review),
    ]);

    if (rule.reviewMode === 'EXPERT_GROUP' && review?.expertGroupId && newExpert) {
      const group = await tx.expertGroups.findExpertGroupById(review.expertGroupId);
      if (group && !group.memberIds.includes(newExpert.id)) {
        throw new DomainError(
          'EXPERT_AVOIDANCE_CONFLICT',
          `人员「${newExpert.displayName}」不在专家组「${group.name}」中`,
          422,
        );
      }
    }

    const oldAssignment = assignments.find(
      (a) => a.userId === oldUserId && a.status === 'ASSIGNED',
    );
    const activeExpertIds = new Set(
      assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
    );

    assertCanReplaceExecutionExpert({
      execution: exec,
      oldAssignment,
      oldSubmission,
      newExpert,
      project,
      projectMemberIds: new Set(await tx.projects.getProjectMemberIds(project.id)),
      activeExpertIds,
      reason,
      reviewMode: rule.reviewMode,
      organizerId: review?.createdBy ?? null,
    });

    await tx.executions.replaceExecutionExpert({
      oldAssignmentId: oldAssignment!.id,
      executionId: execId,
      newAssignmentId: crypto.randomUUID(),
      newUserId,
      reason,
      actorId: actor.id,
    });

    // 更换专家是锁定任务唯一允许的调整——项目从原专家的任务移到新专家的任务。
    if (review) {
      await moveProjectOnReplacement(tx, {
        review,
        projectId: project.id,
        oldUserId,
        newUserId,
        actorId: actor.id,
      });
      await refreshReviewTaskStatuses(tx, review.id);
    }

    const eventId = await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'replaceExpert',
      objectType: 'ReviewRound',
      objectId: execId,
      action: 'EXPERT_REPLACED',
      targetType: 'REVIEW_EXECUTION',
      coordinates: {
        projectSetId: project.projectSetId,
        projectId: project.id,
        taskId: review?.taskId ?? null,
      },
      reason,
      publicFact: { oldUserId, newUserId },
      notify: {
        eventType: 'REVIEW_EXPERT_REPLACED',
        recipientIds: [oldUserId],
        includeActor: true,
        category: 'EXPERT_REPLACED',
        title: `评审分配已调整：${project.name} · ${activity.title}`,
        content: `调离原因：${reason}`,
        targetUrl: `/projects/${project.id}`,
        refEntityId: execId,
      },
    });
    await publishDomainEvent(tx, {
      type: 'REVIEW_EXPERT_REPLACED',
      notification: {
        recipientIds: [newUserId],
        category: 'TODO_SCORE',
        title: `待打分（替补分配）：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
        content: '您已被替补分配参与本次评审，请查收材料并完成打分。',
        targetUrl: `/executions/${execId}/score`,
        refEntityId: execId,
        eventId,
      },
    });
  });

  return { replaced: true };
}
