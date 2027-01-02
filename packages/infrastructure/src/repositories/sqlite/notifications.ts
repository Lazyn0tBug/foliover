import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import type {
  NotificationRecord,
  NotificationRepository,
} from '../../../../domain/src/ports/notifications.ts';

/** 站内通知的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createNotificationRepositories(db: DbClient): {
  notifications: NotificationRepository;
} {
  const notifications: NotificationRepository = {
    async insertNotification(input) {
      db.prepare(
        `INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id, event_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.recipientId,
        input.category,
        input.title,
        input.content,
        input.targetUrl,
        input.refEntityId ?? null,
        input.eventId ?? null,
      );
    },

    async listNotifications(recipientId, isReadFilter, page, pageSize) {
      const conditions = ['recipient_id = ?'];
      const args: any[] = [recipientId];
      if (isReadFilter === true) conditions.push('is_read = 1');
      if (isReadFilter === false) conditions.push('is_read = 0');
      const whereSql = conditions.join(' AND ');

      const total = (
        db.prepare(`SELECT COUNT(*) AS c FROM sys_notification WHERE ${whereSql}`).get(...args) as {
          c: number;
        }
      ).c;
      const rows = db
        .prepare(
          `SELECT * FROM sys_notification WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        )
        .all(...args, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;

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
          createdAt: sqliteTimeToIso(n.created_at),
        })),
        total,
      };
    },

    async countUnreadNotifications(recipientId) {
      const row = db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM sys_notification WHERE recipient_id = ? AND is_read = 0`,
        )
        .get(recipientId) as { cnt: number };
      return Number(row.cnt ?? 0);
    },

    async findNotificationRecipient(notificationId) {
      const row = db
        .prepare(`SELECT recipient_id FROM sys_notification WHERE id = ?`)
        .get(notificationId) as { recipient_id: string } | undefined;
      return row?.recipient_id;
    },

    async markNotificationRead(notificationId, recipientId) {
      db.prepare(`UPDATE sys_notification SET is_read = 1 WHERE id = ? AND recipient_id = ?`).run(
        notificationId,
        recipientId,
      );
    },

    async markAllNotificationsRead(recipientId) {
      db.prepare(
        `UPDATE sys_notification SET is_read = 1 WHERE recipient_id = ? AND is_read = 0`,
      ).run(recipientId);
    },
  };

  return { notifications };
}
