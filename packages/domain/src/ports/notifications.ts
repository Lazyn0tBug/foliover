// 站内通知的仓储接口。

export interface NotificationRecord {
  id: string;
  category: string;
  title: string;
  content?: string | null;
  targetUrl?: string | null;
  refEntityId?: string | null;
  eventId?: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface NotificationRepository {
  insertNotification(input: {
    id: string;
    recipientId: string;
    category: string;
    title: string;
    content: string;
    targetUrl: string;
    refEntityId?: string | null;
    eventId?: number | null;
  }): Promise<void>;
  listNotifications(
    recipientId: string,
    isReadFilter: boolean | undefined,
    page: number,
    pageSize: number,
  ): Promise<{ items: NotificationRecord[]; total: number }>;
  countUnreadNotifications(recipientId: string): Promise<number>;
  findNotificationRecipient(notificationId: string): Promise<string | undefined>;
  markNotificationRead(notificationId: string, recipientId: string): Promise<void>;
  markAllNotificationsRead(recipientId: string): Promise<void>;
}
