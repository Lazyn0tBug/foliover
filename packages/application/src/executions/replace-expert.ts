/**
 * 打分中更换专家：作废原分配、建立新分配，并同步任务与项目归属。
 */
import crypto from 'node:crypto';
import { assertCanReplaceExecutionExpert } from '../../../domain/src/activities/review/execution/replace-expert.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { UseCaseContext, ReqBody } from '../context.ts';
import { moveProjectOnReplacement, refreshReviewTaskStatuses } from '../review-tasks.ts';
import { findItemReview } from '../reviews/locks.ts';

export async function replaceExecutionExpert(
  ctx: UseCaseContext,
  input: { execId: string; userId: string; body: ReqBody<'replaceExpert'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const oldUserId = String(input.userId);
  const body = input.body;
  const newUserId = String(body.newUserId ?? '').trim();
  const reason = String(body.reason ?? '').trim();

  if (!newUserId) {
    throw new DomainError('VALIDATION_ERROR', '请选择拟替换的新专家 newUserId');
  }

  await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const activity = await tx.activities.findActivityById(exec.activityId);
    if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

    const [assignments, oldSubmission, newExpert] = await Promise.all([
      tx.executions.listExecutionAssignments(execId),
      tx.executions.findExecutionSubmission(execId, oldUserId),
      tx.users.findUserById(newUserId),
    ]);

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
    const review = await findItemReview(tx, activity);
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

    await tx.notifications.insertNotification({
      id: crypto.randomUUID(),
      recipientId: oldUserId,
      category: 'EXPERT_REPLACED',
      title: `评审分配已调整：${project.name} · ${activity.title}`,
      content: `调离原因：${reason}`,
      targetUrl: `/projects/${project.id}`,
      refEntityId: execId,
    });
    await tx.notifications.insertNotification({
      id: crypto.randomUUID(),
      recipientId: newUserId,
      category: 'TODO_SCORE',
      title: `待打分（替补分配）：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
      content: '您已被替补分配参与本次评审，请查收材料并完成打分。',
      targetUrl: `/executions/${execId}/score`,
      refEntityId: execId,
    });

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'EXPERT_REPLACED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      reason,
      diffSnapshot: { oldUserId, newUserId },
      clientIp: clientIp,
    });
  });

  return { replaced: true };
}
