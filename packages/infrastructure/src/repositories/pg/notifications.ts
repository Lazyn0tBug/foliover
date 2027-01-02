import type { Sql } from 'postgres';
import { toIsoStringRequired } from '../../../../db/src/pg/converters.ts';
import type {
  NotificationRecord,
  NotificationRepository,
} from '../../../../domain/src/ports/notifications.ts';

/** 站内通知的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createNotificationRepositories(q: Sql): { notifications: NotificationRepository } {
  const notifications: NotificationRepository = {
    async insertNotification(input) {
      await q`
        INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id, event_id)
        VALUES (${input.id}, ${input.recipientId}, ${input.category}, ${input.title}, ${input.content}, ${input.targetUrl}, ${input.refEntityId ?? null}, ${input.eventId ?? null})
      `;
    },

    async listNotifications(recipientId, isReadFilter, page, pageSize) {
      const conditions = ['recipient_id = $1'];
      const args: any[] = [recipientId];
      if (isReadFilter === true) conditions.push('is_read = true');
      if (isReadFilter === false) conditions.push('is_read = false');
      const whereSql = conditions.join(' AND ');
      const countRows = await q.unsafe<{ c: number }[]>(
        `SELECT COUNT(*)::int AS c FROM sys_notification WHERE ${whereSql}`,
        args,
      );
      const rows = await q.unsafe<Record<string, any>[]>(
        `SELECT * FROM sys_notification WHERE ${whereSql} ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
        [recipientId, pageSize, (page - 1) * pageSize],
      );
      return {
        items: rows.map((n): NotificationRecord => ({
          id: n.id,
          category: n.category,
          title: n.title,
          content: n.content ?? null,
          targetUrl: n.target_url ?? null,
          refEntityId: n.ref_entity_id ?? null,
          eventId: n.event_id === null || n.event_id === undefined ? null : Number(n.event_id),
          isRead: Boolean(n.is_read),
          createdAt: toIsoStringRequired(n.created_at),
        })),
        total: Number(countRows[0]?.c ?? 0),
      };
    },

    async countUnreadNotifications(recipientId) {
      const rows = await q<{ cnt: number }[]>`
        SELECT COUNT(*)::int AS cnt FROM sys_notification WHERE recipient_id = ${recipientId} AND is_read = false
      `;
      return Number(rows[0]?.cnt ?? 0);
    },

    async findNotificationRecipient(notificationId) {
      const rows = await q<{ recipient_id: string }[]>`
        SELECT recipient_id FROM sys_notification WHERE id = ${notificationId}
      `;
      return rows[0]?.recipient_id;
    },

    async markNotificationRead(notificationId, recipientId) {
      await q`UPDATE sys_notification SET is_read = true WHERE id = ${notificationId} AND recipient_id = ${recipientId}`;
    },

    async markAllNotificationsRead(recipientId) {
      await q`UPDATE sys_notification SET is_read = true WHERE recipient_id = ${recipientId} AND is_read = false`;
    },
  };

  return { notifications };
}
