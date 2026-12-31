import { DomainError } from '../../domain/src/common/errors.ts';
import {
  assertCanViewProject,
  itemStatusForRole,
  sanitizeExecutionForRole,
} from './review-shared.ts';
import { confirmedExecutionIds } from './review-confirmations.ts';
import { loadItemRule } from './review-rule.ts';
import type { UseCaseContext } from './context.ts';
import { resolveItemExpertIds } from './assignments/review-tasks.ts';

export async function getActivity(ctx: UseCaseContext, input: { activityId: string }) {
  const { repos, actor } = ctx;
  const activityId = String(input.activityId);
  const activity = await repos.activities.findActivityById(activityId);
  if (!activity) {
    throw new DomainError('NOT_FOUND', '评审项不存在');
  }

  const project = await assertCanViewProject(repos, actor, activity.projectId);
  const [reviewSpec, rawExecutions, sessionItems] = await Promise.all([
    repos.executions.findReviewSpec(activityId),
    repos.executions.listExecutionsByActivity(activityId),
    repos.reviewSessions.listItemsByActivities([activityId]),
  ]);

  const activeSessionItems = sessionItems.filter((i) => i.executionId && !i.cancelledAt);
  const sessionIds = [...new Set(activeSessionItems.map((i) => i.sessionId))];
  const sessions =
    sessionIds.length > 0 ? await repos.reviewSessions.listSessionsByIds(sessionIds) : [];
  const sessionById = new Map(sessions.map((s) => [s.id, s]));
  const sessionByExecId = new Map(
    activeSessionItems.map((i) => {
      const s = sessionById.get(i.sessionId);
      return [
        i.executionId!,
        s
          ? {
              id: s.id,
              seq: s.seq,
              title: s.title,
              scheduledAt: s.scheduledAt,
              mode: s.mode,
              location: s.location,
            }
          : null,
      ] as const;
    }),
  );

  const baseline = reviewSpec?.rubricBaselineId
    ? await repos.rubrics.findBaselineById(reviewSpec.rubricBaselineId)
    : undefined;
  const review = activity.reviewId
    ? await repos.reviews.findReviewById(activity.reviewId)
    : undefined;
  const confirmed = confirmedExecutionIds(rawExecutions);
  const sanitizedExecutions = await Promise.all(
    rawExecutions.map(async (e) => {
      const experts = await repos.executions.listExecutionAssignmentsWithUsers(e.id);
      return {
        ...sanitizeExecutionForRole(e, actor, { confirmed: confirmed.has(e.id) }),
        session: sessionByExecId.get(e.id) ?? null,
        experts: experts.map((ex) => ({
          id: ex.id,
          userId: ex.userId,
          displayName: ex.displayName,
          deptCode: ex.deptCode,
          industryCode: ex.industryCode,
          assignMode: ex.assignMode,
          status: ex.status,
          replaceReason: ex.replaceReason ?? null,
        })),
      };
    }),
  );

  const current = sanitizedExecutions.find((e) => e.id === activity.currentExecutionId);
  const shownActivity = {
    ...activity,
    status: itemStatusForRole(activity.status, current?.awaitingConfirmation ?? false, actor),
  };

  return {
    activity: shownActivity,
    project,
    reviewSpec: reviewSpec ?? null,
    /** 评审项现在适用的评审规则；frozen 表示评审开评时已记下 */
    reviewRule:
      activity.activityType === 'REVIEW'
        ? { ...(await loadItemRule(repos, review)), frozen: !!review?.reviewRule }
        : null,
    rubricMeta: baseline
      ? {
          baselineId: baseline.id,
          rubricId: baseline.rubricId,
          code: baseline.code,
          name: baseline.name,
          kind: baseline.kind,
          revision: baseline.revision,
          frozen: !!baseline.frozenAt,
        }
      : null,
    executions: sanitizedExecutions,
    taskExperts: await listTaskExperts(repos, activity),
  };
}

/** 评审项按任务确定的专家（开评时带入执行）；尚未分派时为空。 */
async function listTaskExperts(
  repos: UseCaseContext['repos'],
  activity: { reviewId?: string | null; projectId: string },
) {
  if (!activity.reviewId) return [];
  const ids = await resolveItemExpertIds(repos, activity.reviewId, activity.projectId);
  if (ids.length === 0) return [];
  const byId = new Map((await repos.users.findUsersByIds(ids)).map((u) => [u.id, u]));
  const experts = [];
  for (const id of ids) {
    const u = byId.get(id);
    if (u) {
      experts.push({
        userId: u.id,
        displayName: u.displayName,
        deptCode: u.deptCode,
        industryCode: u.industryCode,
      });
    }
  }
  return experts;
}
