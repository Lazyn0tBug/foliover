/**
 * 正式评审会挑选专家（DOC-02 §8.3 selectExperts）：
 * 评审前挑选一组专家，全体专家评全部参评项目，各场评审会共用。
 * 回避由业务管理员线下掌握，系统只检查专家角色与兼任冲突（组织评审的业务管理员、参评项目的项目人员）。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { actorRoleOf, isScoreBlind } from '../../../domain/src/common/permissions.ts';
import type { UserRecord } from '../../../domain/src/common/types.ts';
import {
  FORMAL_MEETING_CONFLICT_REASONS,
  describeAvoidance,
  evaluateAvoidance,
} from '../../../domain/src/review/assignments/avoidance.ts';
import { assertReviewNotClosed } from '../../../domain/src/review/reviews.ts';
import type { ReviewAssignment } from '../../../domain/src/review/assignments/types.ts';
import type { ReqBody, UseCaseContext } from '../context.ts';
import { publishDomainEvent } from '../domain-events.ts';
import { assertReviewBizAdminNoConflict } from '../role-conflicts.ts';
import { loadReview, uniqueIds } from '../review-shared.ts';
import {
  listActiveReviewTasks,
  refreshReviewTaskStatuses,
  reviewTaskTitle,
} from './review-tasks.ts';
import { buildDispatchProjects, buildTaskViews } from './tasks.ts';
import { loadDispatchBaseline } from './dispatch.ts';

function assertSelectableExpert(u: UserRecord): void {
  if (u.status !== 'ACTIVE') {
    throw new DomainError('VALIDATION_ERROR', `人员「${u.displayName}」账号已停用，不能担任专家`);
  }
  if (isScoreBlind(u)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `人员「${u.displayName}」为系统管理员，实行分数盲视隔离，不能担任专家`,
    );
  }
  if (!u.isExpert) {
    throw new DomainError('VALIDATION_ERROR', `人员「${u.displayName}」没有专家角色，不能担任专家`);
  }
}

export async function selectFormalExperts(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'selectExperts'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const reviewId = String(input.reviewId);
  const expertIds = uniqueIds(input.body.expertIds);
  if (expertIds.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '请至少挑选 1 位专家');
  }
  await loadReview(repos, reviewId);

  const result = await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    assertReviewNotClosed(review);
    await assertReviewBizAdminNoConflict(tx, actor, review);

    const base = await loadDispatchBaseline(tx, review, input.body.projectIds?.map(String));
    if (base.scopeIds.length === 0) {
      throw new DomainError('VALIDATION_ERROR', '当前没有未开评的参评项目需要分派');
    }
    const projects = await buildDispatchProjects(tx, base.states, base.lockedTasks, base.scopeIds, {
      allowStarted: false,
    });

    const users = await tx.users.findUsersByIds(expertIds);
    const byId = new Map(users.map((u) => [u.id, u]));
    const experts: UserRecord[] = [];
    for (const id of expertIds) {
      const u = byId.get(id);
      if (!u) throw new DomainError('VALIDATION_ERROR', `所选专家不存在：${id}`);
      assertSelectableExpert(u);
      experts.push(u);
    }

    // 正式评审会只检查兼任冲突（组织评审的业务管理员、参评项目的项目人员），不做同行业/同部门回避校验。
    const conflicts: Array<{ projectId: string; userId: string; reasons: string[] }> = [];
    for (const exp of experts) {
      for (const project of projects) {
        const hits = evaluateAvoidance(
          exp,
          project.avoidance,
          { projectMemberIds: project.memberIds, organizerId: review.createdBy },
          FORMAL_MEETING_CONFLICT_REASONS,
        );
        if (hits.length > 0) {
          conflicts.push({ projectId: project.id, userId: exp.id, reasons: hits });
        }
      }
    }
    if (conflicts.length > 0) {
      const first = conflicts[0]!;
      const who = byId.get(first.userId)?.displayName ?? first.userId;
      throw new DomainError(
        'AVOIDANCE_CONFLICT',
        `所选专家存在 ${conflicts.length} 处兼任冲突，例如「${who}」是${describeAvoidance(first.reasons as any)}`,
        409,
        { conflicts },
      );
    }

    const scopeSet = new Set(base.scopeIds);
    const kept = new Map<string, ReviewAssignment>();
    let cancelled = 0;
    for (const t of base.affectedTasks) {
      const remaining = t.projectIds.filter((id) => !scopeSet.has(id));
      await tx.reviewAssignments.setTaskProjects(t.id, remaining);
      if (remaining.length === 0) {
        await tx.reviewAssignments.updateTask(t.id, { status: 'CANCELLED' });
        cancelled += 1;
      } else {
        kept.set(t.assigneeId, { ...t, projectIds: remaining });
      }
    }
    for (const t of base.unlockedTasks) {
      if (!base.affectedTasks.includes(t) && !kept.has(t.assigneeId)) kept.set(t.assigneeId, t);
    }

    const defaultTitle = reviewTaskTitle(review);
    const touchedTaskIds: string[] = [];
    for (const exp of experts) {
      const assignProjectIds = projects
        .filter((p) => !p.lockedAssigneeIds.includes(exp.id))
        .map((p) => p.id);
      if (assignProjectIds.length === 0) continue;

      const existing = kept.get(exp.id);
      let taskId: string;
      if (existing) {
        taskId = existing.id;
        await tx.reviewAssignments.setTaskProjects(taskId, [
          ...existing.projectIds,
          ...assignProjectIds,
        ]);
      } else {
        taskId = crypto.randomUUID();
        await tx.reviewAssignments.createTask({
          id: taskId,
          taskType: 'REVIEW',
          title: defaultTitle,
          assigneeId: exp.id,
          assigneeRole: 'EXPERT',
          sourceType: 'REVIEW',
          sourceId: review.id,
          projectIds: assignProjectIds,
          createdBy: actor.id,
        });
      }
      touchedTaskIds.push(taskId);
      await publishDomainEvent(tx, {
        type: 'EXPERT_DISPATCHED',
        notification: {
          recipientIds: [exp.id],
          category: 'SYSTEM',
          title: `新的评审分派：${review.title}（${assignProjectIds.length} 个项目）`,
          content: '您已被选为本次正式评审会专家，开评后请在待办中完成各参评项目的打分。',
          targetUrl: '/',
          refEntityId: taskId,
        },
      });
    }

    const params = { expertsPerProject: experts.length, maxProjectsPerExpert: null };
    await tx.reviews.updateReview(review.id, { dispatchParams: params });
    await refreshReviewTaskStatuses(tx, review.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'FORMAL_EXPERTS_SELECTED',
      targetType: 'REVIEW',
      targetId: review.id,
      diffSnapshot: {
        expertIds,
        projectIds: base.scopeIds,
        cancelledTaskCount: cancelled,
      },
      clientIp,
    });
    return { touchedTaskIds, cancelled };
  });

  const active = await listActiveReviewTasks(repos, reviewId);
  return {
    reviewId,
    taskIds: result.touchedTaskIds,
    cancelledTaskCount: result.cancelled,
    tasks: await buildTaskViews(repos, active),
  };
}
