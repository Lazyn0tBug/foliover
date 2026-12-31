/**
 * 评审会的查看与通知：业务管理员在评审页看全部场次与日程（计划与实际对照）；
 * 项目人员在项目页、专家在待办里只看到与自己有关的日程。发出通知给日程里的项目人员与专家。
 */
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import {
  sessionItemStatus,
  sessionStatus,
  SESSION_ITEM_STATUS_LABELS,
  SESSION_STATUS_LABELS,
  type ReviewSession,
  type ReviewSessionItem,
} from '../../domain/src/review/sessions.ts';
import type { ReviewExecutionSummary } from '../../domain/src/review/types.ts';
import { ACTIVE_TASK_STATUSES, resolveItemExpertIds } from './assignments/review-tasks.ts';
import type { UseCaseContext } from './context.ts';
import { publishDomainEvent } from './domain-events.ts';
import { assertCanViewProject, loadReview } from './review-shared.ts';

const MODE_LABELS = { OFFLINE: '线下', ONLINE: '线上' } as const;

function itemView(
  item: ReviewSessionItem,
  exec: ReviewExecutionSummary | undefined,
  project: { id: string; name: string; projectCode: string } | undefined,
) {
  const status = sessionItemStatus(item, exec);
  return {
    ...item,
    status,
    statusLabel: SESSION_ITEM_STATUS_LABELS[status],
    projectId: project?.id ?? null,
    projectName: project?.name ?? null,
    projectCode: project?.projectCode ?? null,
    roundNo: exec?.sequenceNo ?? null,
    /** 实际出分的时间（作废的那一次照旧显示） */
    scoredAt: exec && exec.lifecycleStatus === 'COMPLETED' ? (exec.completedAt ?? null) : null,
    revoked: exec?.isRevoked ?? false,
  };
}

type ItemView = ReturnType<typeof itemView>;

/** 把场次与日程组装成视图；只取给定评审项的日程时，场次也只留有这些日程的 */
async function assemble(
  repos: RepositoryBundle,
  sessions: readonly ReviewSession[],
  items: readonly ReviewSessionItem[],
) {
  const activityIds = [...new Set(items.map((i) => i.activityId))];
  const activities = await Promise.all(
    activityIds.map((id) => repos.activities.findActivityById(id)),
  );
  const projectOf = new Map(activities.filter((a) => !!a).map((a) => [a!.id, a!.projectId]));
  const [execs, projects] = await Promise.all([
    repos.executions.listExecutionSummariesByActivityIds(activityIds),
    repos.projects.findProjectsByIds([...new Set(projectOf.values())]),
  ]);
  const execById = new Map(execs.map((e) => [e.id, e]));
  const projectById = new Map(projects.map((p) => [p.id, p]));
  // 专家组来自评审的分派（选择专家是评审会的前置任务）；评审会只看各项目有没有专家。
  const reviewOf = new Map(sessions.map((s) => [s.id, s.reviewId]));
  const experts = new Map<string, number>();
  for (const item of items.filter((i) => !i.executionId)) {
    const pid = projectOf.get(item.activityId);
    const rid = reviewOf.get(item.sessionId);
    const key = `${rid}:${pid}`;
    if (pid && rid && !experts.has(key)) {
      experts.set(key, (await resolveItemExpertIds(repos, rid, pid)).length);
    }
  }
  const bySession = new Map<string, Array<ItemView & { expertCount: number }>>();
  for (const item of items) {
    const pid = projectOf.get(item.activityId);
    const view = itemView(
      item,
      item.executionId ? execById.get(item.executionId) : undefined,
      pid ? projectById.get(pid) : undefined,
    );
    // 开评过的日程看那一轮的专家；还没开评的看评审现在的分派
    const expertCount = item.executionId
      ? (await repos.executions.listExecutionAssignments(item.executionId)).filter(
          (a) => a.status === 'ASSIGNED',
        ).length
      : (experts.get(`${reviewOf.get(item.sessionId)}:${pid}`) ?? 0);
    bySession.set(item.sessionId, [
      ...(bySession.get(item.sessionId) ?? []),
      { ...view, expertCount },
    ]);
  }
  return sessions.map((s) => {
    const list = bySession.get(s.id) ?? [];
    const status = sessionStatus(list.map((i) => i.status));
    return {
      ...s,
      status,
      statusLabel: SESSION_STATUS_LABELS[status],
      modeLabel: s.mode ? MODE_LABELS[s.mode] : null,
      /** 等待开评的日程里还没有专家的项目数 */
      missingExpertCount: list.filter((i) => i.status === 'SCHEDULED' && i.expertCount === 0)
        .length,
      items: list,
    };
  });
}

/**
 * 评审页：全部场次与日程，以及还没有排进任何一场的评审项（未开始）。
 * 每个评审项另给出能不能排进新的一场（有结论、在等开评、在打分中的不能）。
 */
export async function listReviewSessions(ctx: UseCaseContext, input: { reviewId: string }) {
  const review = await loadReview(ctx.repos, String(input.reviewId));
  const [sessions, activities] = await Promise.all([
    ctx.repos.reviewSessions.listSessionsByReview(review.id),
    ctx.repos.activities.listActivitiesByReview(review.id),
  ]);
  const items = await ctx.repos.reviewSessions.listItemsBySessions(sessions.map((s) => s.id));
  const views = await assemble(ctx.repos, sessions, items);
  const projects = await ctx.repos.projects.findProjectsByIds(activities.map((a) => a.projectId));
  const nameOf = new Map(projects.map((p) => [p.id, p.name]));
  const flat = views.flatMap((v) => v.items);
  const execs = await ctx.repos.executions.listExecutionSummariesByActivityIds(
    activities.map((a) => a.id),
  );
  return {
    sessions: views,
    activities: activities.map((a) => {
      const mine = flat.filter((i) => i.activityId === a.id);
      const cur = execs.find((e) => e.id === a.currentExecutionId);
      const waiting = mine.some((i) => i.status === 'SCHEDULED');
      const concluded = ['PASSED', 'FAILED_FINAL', 'CLOSED'].includes(a.status);
      return {
        activityId: a.id,
        projectId: a.projectId,
        projectName: nameOf.get(a.projectId) ?? null,
        activityStatus: a.status,
        /** 没有排进过任何一场（取消的不算） */
        notStarted: mine.every((i) => i.status === 'CANCELLED'),
        schedulable: !concluded && !waiting && cur?.lifecycleStatus !== 'SCORING',
      };
    }),
  };
}

/** 项目页：这个项目在各个评审里的日程 */
export async function listProjectSessions(ctx: UseCaseContext, input: { projectId: string }) {
  const projectId = String(input.projectId);
  await assertCanViewProject(ctx.repos, ctx.actor, projectId);
  const activities = (await ctx.repos.activities.listActivitiesByProject(projectId)).filter(
    (a) => a.activityType === 'REVIEW' && a.reviewId,
  );
  return {
    sessions: await sessionsOfActivities(
      ctx.repos,
      activities.map((a) => a.id),
    ),
  };
}

/** 专家：自己被分派的评审里，所分项目的日程 */
export async function listMySessions(ctx: UseCaseContext) {
  const tasks = await ctx.repos.reviewAssignments.listTasks({
    sourceType: 'REVIEW',
    assigneeId: ctx.actor.id,
    statuses: ACTIVE_TASK_STATUSES,
  });
  const activityIds: string[] = [];
  for (const t of tasks) {
    const items = await ctx.repos.activities.listActivitiesByReview(t.sourceId);
    for (const a of items) if (t.projectIds.includes(a.projectId)) activityIds.push(a.id);
  }
  return { sessions: await sessionsOfActivities(ctx.repos, [...new Set(activityIds)]) };
}

async function sessionsOfActivities(repos: RepositoryBundle, activityIds: readonly string[]) {
  const items = await repos.reviewSessions.listItemsByActivities(activityIds);
  const sessions = await repos.reviewSessions.listSessionsByIds([
    ...new Set(items.map((i) => i.sessionId)),
  ]);
  const reviews = await Promise.all(
    [...new Set(sessions.map((s) => s.reviewId))].map((id) => repos.reviews.findReviewById(id)),
  );
  const reviewById = new Map(reviews.filter((r) => !!r).map((r) => [r!.id, r!]));
  const views = await assemble(repos, sessions, items);
  return views
    .map((v) => ({
      ...v,
      reviewTitle: reviewById.get(v.reviewId)?.title ?? null,
      reviewCode: reviewById.get(v.reviewId)?.reviewCode ?? null,
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.seq - b.seq);
}

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false }).replace(/:\d\d$/, '') : '待定';

/**
 * 发出通知：给日程里（未取消）各项目的人员与分派到这些项目的专家；项目人员的通知写本项目的计划时间。
 * 再发即重发，清掉须重发的标记。
 */
export async function sendSessionNotice(ctx: UseCaseContext, input: { sessionId: string }) {
  return ctx.repos.runInTx(async (tx) => {
    const session = await tx.reviewSessions.findSessionById(String(input.sessionId));
    if (!session) throw new DomainError('NOT_FOUND', '评审会不存在');
    const review = await tx.reviews.findReviewByIdForUpdate(session.reviewId);
    if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
    const items = (await tx.reviewSessions.listItemsBySessions([session.id])).filter(
      (i) => !i.cancelledAt,
    );
    if (items.length === 0) {
      throw new DomainError('VALIDATION_ERROR', '这一场还没有安排项目，不能发通知');
    }
    const activities = await Promise.all(
      items.map((i) => tx.activities.findActivityById(i.activityId)),
    );
    const plannedOf = new Map<string, string | null>();
    items.forEach((i, n) => {
      const a = activities[n];
      if (a) plannedOf.set(a.projectId, i.plannedAt);
    });
    const projectIds = [...plannedOf.keys()];
    const projects = await tx.projects.findProjectsByIds(projectIds);
    const nameOf = new Map(projects.map((p) => [p.id, p.name]));
    const head = `${review.title} · ${session.title}`;
    const where = [session.mode ? MODE_LABELS[session.mode] : null, session.location]
      .filter(Boolean)
      .join(' ');
    const recipients = new Map<string, string[]>();
    const memberRows = await tx.projects.listProjectMemberIdsByProjectIds(projectIds);
    for (const r of memberRows) {
      recipients.set(r.userId, [
        ...(recipients.get(r.userId) ?? []),
        `${nameOf.get(r.projectId) ?? '项目'}：${fmt(plannedOf.get(r.projectId) ?? null)}`,
      ]);
    }
    for (const pid of projectIds) {
      for (const uid of await resolveItemExpertIds(tx, review.id, pid)) {
        recipients.set(uid, [
          ...(recipients.get(uid) ?? []),
          `${nameOf.get(pid) ?? '项目'}：${fmt(plannedOf.get(pid) ?? null)}`,
        ]);
      }
    }
    const resend = !!session.noticeSentAt;
    for (const [recipientId, lines] of recipients) {
      await publishDomainEvent(tx, {
        type: 'REVIEW_SESSION_NOTIFIED',
        notification: {
          recipientIds: [recipientId],
          category: 'SYSTEM',
          title: `${resend ? '评审会通知（更新）' : '评审会通知'}：${head}`.slice(0, 200),
          content: [
            `时间：${fmt(session.scheduledAt)}${where ? `；${where}` : ''}`,
            ...new Set(lines),
            session.note ?? '',
          ]
            .filter(Boolean)
            .join('\n'),
          targetUrl: '/',
          refEntityId: session.id,
        },
      });
    }
    const at = new Date().toISOString();
    await tx.reviewSessions.updateSession(session.id, { noticeSentAt: at, noticeStale: false });
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: resend ? 'REVIEW_SESSION_NOTICE_RESENT' : 'REVIEW_SESSION_NOTICE_SENT',
      targetType: 'REVIEW_SESSION',
      targetId: session.id,
      diffSnapshot: { reviewId: review.id, recipientCount: recipients.size, projectIds },
      clientIp: ctx.clientIp,
    });
    return { noticeSentAt: at, recipientCount: recipients.size };
  });
}
