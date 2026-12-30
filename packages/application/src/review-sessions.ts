/**
 * 评审会与日程的登记（DOC-02 §8.3 arrangeSession / scheduleItem / cancelScheduleItem）。
 * 评审会只登记线下已经安排好的：一场会议或一次组织，参加的项目各一条日程。
 * 排进日程的项目才能开评；取消日程只做标记，留着与实际对照。通知发出后再改，标出通知须重发。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { Activity } from '../../domain/src/research/types.ts';
import {
  assertCanSchedule,
  isOpenItem,
  normalizeSessionFields,
  normalizeTime,
  planCancelItem,
  requireOpenItem,
  sessionItemStatus,
  sessionStatus,
  type ReviewSession,
  type ReviewSessionItem,
  type SessionStatus,
} from '../../domain/src/review/sessions.ts';
import type { Review } from '../../domain/src/review/types.ts';
import type { ReqBody, UseCaseContext } from './context.ts';

const nowIso = () => new Date().toISOString();

/** 一场的状态，由它的日程与各自那一次评审推出 */
export async function statusOfSession(
  repos: RepositoryBundle,
  items: readonly ReviewSessionItem[],
): Promise<SessionStatus> {
  const execIds = items.map((i) => i.executionId).filter((id): id is string => !!id);
  const execs = await Promise.all(execIds.map((id) => repos.executions.findExecutionById(id)));
  const byId = new Map(execs.filter((e) => !!e).map((e) => [e!.id, e!]));
  return sessionStatus(
    items.map((i) => sessionItemStatus(i, i.executionId ? byId.get(i.executionId) : undefined)),
  );
}

async function loadSessionForWrite(tx: RepositoryBundle, sessionId: string) {
  const session = await tx.reviewSessions.findSessionById(sessionId);
  if (!session) throw new DomainError('NOT_FOUND', '评审会不存在');
  const review = await tx.reviews.findReviewByIdForUpdate(session.reviewId);
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  return { session, review };
}

async function audit(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  action: string,
  session: ReviewSession,
  diff: Record<string, unknown>,
) {
  await tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: actorRoleOf(ctx.actor),
    action,
    targetType: 'REVIEW_SESSION',
    targetId: session.id,
    diffSnapshot: { reviewId: session.reviewId, seq: session.seq, ...diff },
    clientIp: ctx.clientIp,
  });
}

/** 通知已发出的一场，再改时间、地点或日程后标出须重发 */
async function markNoticeStale(tx: RepositoryBundle, session: ReviewSession) {
  if (session.noticeSentAt && !session.noticeStale) {
    await tx.reviewSessions.updateSession(session.id, { noticeStale: true });
  }
}

/**
 * 把评审项排进一场；同一场里已有等待开评的日程则改它的计划时间。
 * 返回新排进的与改了时间的条数。
 */
async function scheduleItems(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  session: ReviewSession,
  review: Review,
  entries: ReadonlyArray<{ activityId: string; plannedAt?: string | null }>,
): Promise<{ added: string[]; replanned: string[] }> {
  const items = await tx.activities.listActivitiesByReview(review.id);
  const byId = new Map(items.map((a) => [a.id, a]));
  const sessionItems = await tx.reviewSessions.listItemsBySessions([session.id]);
  const status = await statusOfSession(tx, sessionItems);
  const existing = await tx.reviewSessions.listItemsByActivities(entries.map((e) => e.activityId));
  const added: string[] = [];
  const replanned: string[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.activityId)) continue;
    seen.add(entry.activityId);
    const activity = byId.get(entry.activityId);
    if (!activity) throw new DomainError('VALIDATION_ERROR', '只能安排本评审的评审项');
    const plannedAt =
      entry.plannedAt === undefined
        ? session.scheduledAt
        : normalizeTime(entry.plannedAt, '计划时间');
    const open = existing.filter((i) => i.activityId === activity.id && isOpenItem(i));
    const here = open.find((i) => i.sessionId === session.id);
    if (here) {
      if (here.plannedAt !== plannedAt) {
        await tx.reviewSessions.updateItem(here.id, { plannedAt });
        replanned.push(here.id);
      }
      continue;
    }
    assertCanSchedule({
      sessionStatus: status,
      activity,
      reviewId: review.id,
      openItemElsewhere: open.length > 0,
      hasScoringRound: await hasScoringRound(tx, activity),
    });
    const item: ReviewSessionItem = {
      id: crypto.randomUUID(),
      sessionId: session.id,
      activityId: activity.id,
      plannedAt,
      executionId: null,
      startedAt: null,
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
      createdBy: ctx.actor.id,
      createdAt: nowIso(),
    };
    await tx.reviewSessions.insertItem(item);
    added.push(item.id);
  }
  return { added, replanned };
}

async function hasScoringRound(tx: RepositoryBundle, activity: Activity): Promise<boolean> {
  if (!activity.currentExecutionId) return false;
  const cur = await tx.executions.findExecutionById(activity.currentExecutionId);
  return !!cur && cur.lifecycleStatus === 'SCORING';
}

/** 新建时默认排进的评审项：还没有结论、没有在等开评、也不在打分中的 */
async function defaultEntries(tx: RepositoryBundle, reviewId: string) {
  const items = await tx.activities.listActivitiesByReview(reviewId);
  const open = await tx.reviewSessions.listItemsByActivities(items.map((a) => a.id));
  const waiting = new Set(open.filter(isOpenItem).map((i) => i.activityId));
  const out: Array<{ activityId: string }> = [];
  for (const a of items) {
    if (['PASSED', 'FAILED_FINAL', 'CLOSED'].includes(a.status)) continue;
    if (waiting.has(a.id) || (await hasScoringRound(tx, a))) continue;
    out.push({ activityId: a.id });
  }
  return out;
}

/** 新建一场评审会，可同时排进日程（不带日程则排进还没有结论的评审项） */
export async function createReviewSession(
  ctx: UseCaseContext,
  input: { reviewId: string; body: ReqBody<'createReviewSession'> },
) {
  const body = input.body;
  return ctx.repos.runInTx(async (tx) => {
    const review = await tx.reviews.findReviewByIdForUpdate(String(input.reviewId));
    if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
    if (review.status === 'CLOSED') {
      throw new DomainError('INVALID_STATE_TRANSITION', '评审已关闭，不能再安排评审会');
    }
    const seq = await tx.reviewSessions.nextSessionSeq(review.id);
    const fields = normalizeSessionFields({
      ...body,
      title: body.title?.trim() ? body.title : `第 ${seq} 场`,
    });
    const at = nowIso();
    const session: ReviewSession = {
      id: crypto.randomUUID(),
      reviewId: review.id,
      seq,
      title: fields.title!,
      scheduledAt: fields.scheduledAt ?? null,
      mode: fields.mode ?? null,
      location: fields.location ?? null,
      note: fields.note ?? null,
      noticeSentAt: null,
      noticeStale: false,
      createdBy: ctx.actor.id,
      createdAt: at,
      updatedAt: at,
    };
    await tx.reviewSessions.insertSession(session);
    const entries = body.items ?? (await defaultEntries(tx, review.id));
    const { added } = await scheduleItems(tx, ctx, session, review, entries);
    await audit(tx, ctx, 'REVIEW_SESSION_CREATED', session, { title: session.title, added });
    return { session, scheduledCount: added.length };
  });
}

/** 修改一场的名称、时间、方式、地点、说明；通知已发出的，改了时间、方式或地点标出须重发 */
export async function updateReviewSession(
  ctx: UseCaseContext,
  input: { sessionId: string; body: ReqBody<'updateReviewSession'> },
) {
  const patch = normalizeSessionFields(input.body);
  return ctx.repos.runInTx(async (tx) => {
    const { session } = await loadSessionForWrite(tx, String(input.sessionId));
    const changed = (Object.keys(patch) as Array<keyof typeof patch>).filter(
      (k) => patch[k] !== session[k],
    );
    if (changed.length === 0) return { session };
    const noticeKeys = changed.some((k) => k === 'scheduledAt' || k === 'mode' || k === 'location');
    await tx.reviewSessions.updateSession(session.id, patch);
    if (noticeKeys) await markNoticeStale(tx, session);
    await audit(tx, ctx, 'REVIEW_SESSION_UPDATED', session, {
      changed,
      before: Object.fromEntries(changed.map((k) => [k, session[k]])),
      after: Object.fromEntries(changed.map((k) => [k, patch[k]])),
    });
    return { session: await tx.reviewSessions.findSessionById(session.id) };
  });
}

/** 在一场里排进评审项，或改同一场里还没开评的日程的计划时间 */
export async function addSessionItems(
  ctx: UseCaseContext,
  input: { sessionId: string; body: ReqBody<'addSessionItems'> },
) {
  return ctx.repos.runInTx(async (tx) => {
    const { session, review } = await loadSessionForWrite(tx, String(input.sessionId));
    if (review.status === 'CLOSED') {
      throw new DomainError('INVALID_STATE_TRANSITION', '评审已关闭，不能再安排项目');
    }
    const result = await scheduleItems(tx, ctx, session, review, input.body.items);
    if (result.added.length + result.replanned.length > 0) {
      await markNoticeStale(tx, session);
      await audit(tx, ctx, 'REVIEW_SESSION_SCHEDULED', session, result);
    }
    return { addedCount: result.added.length, replannedCount: result.replanned.length };
  });
}

async function loadItemForWrite(tx: RepositoryBundle, itemId: string) {
  const item = await tx.reviewSessions.findItemById(itemId);
  if (!item) throw new DomainError('NOT_FOUND', '日程不存在');
  const { session, review } = await loadSessionForWrite(tx, item.sessionId);
  return { item, session, review };
}

/** 改一条还没开评的日程的计划时间 */
export async function updateSessionItem(
  ctx: UseCaseContext,
  input: { itemId: string; body: ReqBody<'updateSessionItem'> },
) {
  const plannedAt = normalizeTime(input.body.plannedAt, '计划时间');
  return ctx.repos.runInTx(async (tx) => {
    const { item, session } = await loadItemForWrite(tx, String(input.itemId));
    if (!isOpenItem(item)) {
      throw new DomainError('INVALID_STATE_TRANSITION', '这条日程已开评或已取消，不能再改时间');
    }
    if (item.plannedAt === plannedAt) return { item };
    await tx.reviewSessions.updateItem(item.id, { plannedAt });
    await markNoticeStale(tx, session);
    await audit(tx, ctx, 'REVIEW_SESSION_ITEM_REPLANNED', session, {
      itemId: item.id,
      activityId: item.activityId,
      before: item.plannedAt,
      after: plannedAt,
    });
    return { item: await tx.reviewSessions.findItemById(item.id) };
  });
}

/** 取消一条还没开评的日程（填原因）；日程保留，用于计划与实际对照 */
export async function cancelSessionItem(
  ctx: UseCaseContext,
  input: { itemId: string; body: { reason?: unknown } },
) {
  return ctx.repos.runInTx(async (tx) => {
    const { item, session } = await loadItemForWrite(tx, String(input.itemId));
    const { reason } = planCancelItem(item, input.body.reason);
    await tx.reviewSessions.updateItem(item.id, {
      cancelledAt: nowIso(),
      cancelledBy: ctx.actor.id,
      cancelReason: reason,
    });
    await markNoticeStale(tx, session);
    await audit(tx, ctx, 'REVIEW_SESSION_ITEM_CANCELLED', session, {
      itemId: item.id,
      activityId: item.activityId,
      reason,
    });
    return { item: await tx.reviewSessions.findItemById(item.id) };
  });
}

/**
 * 开评时把这一次评审记到等待开评的日程上；没有日程不能开评。
 * 由开评用例在事务里调用（评审项已加锁）。
 */
export async function attachExecutionToSchedule(
  tx: RepositoryBundle,
  activityId: string,
  executionId: string,
  startedAt: string,
): Promise<void> {
  const open = requireOpenItem(await tx.reviewSessions.listItemsByActivities([activityId]));
  await tx.reviewSessions.updateItem(open.id, { executionId, startedAt });
}

/** 研发中止后，取消这个项目还在等开评的日程 */
export async function cancelOpenItemsForActivities(
  tx: RepositoryBundle,
  actorId: string,
  activityIds: readonly string[],
  reason: string,
): Promise<number> {
  const items = await tx.reviewSessions.listItemsByActivities(activityIds);
  let n = 0;
  for (const item of items.filter(isOpenItem)) {
    await tx.reviewSessions.updateItem(item.id, {
      cancelledAt: nowIso(),
      cancelledBy: actorId,
      cancelReason: reason,
    });
    const session = await tx.reviewSessions.findSessionById(item.sessionId);
    if (session) await markNoticeStale(tx, session);
    n++;
  }
  return n;
}
