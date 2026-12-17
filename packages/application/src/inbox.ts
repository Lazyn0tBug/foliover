import { DomainError } from '../../domain/src/common/errors.ts';
import type { AdminExecutionTodo } from '../../domain/src/ports/repository-context.ts';
import type { UseCaseContext, QueryInput } from './context.ts';
import { can, isScoreBlind } from '../../domain/src/common/permissions.ts';

export async function listNotifications(
  ctx: UseCaseContext,
  input: { query: QueryInput<'notifications'> },
) {
  const { repos, actor } = ctx;
  const q = input.query;
  const isReadFilter = q.isRead;
  const page = q.page;
  const pageSize = q.pageSize;

  const result = await repos.notifications.listNotifications(
    actor.id,
    isReadFilter,
    page,
    pageSize,
  );
  return { items: result.items, total: result.total, page, pageSize };
}

export async function markNotificationRead(ctx: UseCaseContext, input: { id: string }) {
  const { repos, actor } = ctx;
  const notificationId = String(input.id);
  const ownerId = await repos.notifications.findNotificationRecipient(notificationId);
  if (!ownerId || ownerId !== actor.id) {
    throw new DomainError('NOT_FOUND', '通知不存在');
  }
  await repos.notifications.markNotificationRead(notificationId, actor.id);
  return { read: true };
}

export async function markAllNotificationsRead(ctx: UseCaseContext) {
  const { repos, actor } = ctx;
  await repos.notifications.markAllNotificationsRead(actor.id);
  return { readAll: true };
}

export async function getTodoSummary(ctx: UseCaseContext) {
  const { repos, actor } = ctx;
  const unreadNotifications = await repos.notifications.countUnreadNotifications(actor.id);
  const myScoringExecutions = isScoreBlind(actor)
    ? []
    : await repos.executions.listMyScoringExecutions(actor.id);

  let waitingOrPreparing: AdminExecutionTodo[] = [];
  let scoringInFlight: AdminExecutionTodo[] = [];

  if (can(actor, 'EXECUTION_ORCHESTRATE')) {
    const inFlight = await repos.executions.listInFlightExecutionsForAdmin();
    waitingOrPreparing = inFlight.filter((e) => e.lifecycleStatus === 'PREPARING');
    scoringInFlight = inFlight.filter((e) => e.lifecycleStatus === 'SCORING');
  }

  return {
    myScoringExecutions,
    waitingOrPreparing,
    scoringInFlight,
    unreadNotifications,
  };
}
