import crypto from 'node:crypto';
import {
  createDomainEventBus,
  resolveNotificationRecipients,
  type DomainEvent,
} from '../../domain/src/notifications/events.ts';
import type { NotificationPorts } from '../../domain/src/ports/repository-context.ts';

/**
 * 应用层领域事件总线与站内通知订阅者（DOC-04 §1.1）：
 * 所有业务用例统一通过 publishDomainEvent 发布领域事件，站内通知投递收口于此一处。
 */
export const domainEventBus = createDomainEventBus<NotificationPorts>();

domainEventBus.subscribe(async (tx, event) => {
  const n = event.notification;
  const recipients = resolveNotificationRecipients(n.recipientIds, n.excludeActorId);
  for (const recipientId of recipients) {
    await tx.notifications.insertNotification({
      id: crypto.randomUUID(),
      recipientId,
      category: n.category,
      title: n.title,
      content: n.content,
      targetUrl: n.targetUrl,
      refEntityId: n.refEntityId ?? null,
      eventId: n.eventId ?? null,
    });
  }
});

/** 发布领域事件（在调用方事务或仓储上下文内同步执行订阅者） */
export async function publishDomainEvent(tx: NotificationPorts, event: DomainEvent): Promise<void> {
  await domainEventBus.publish(tx, event);
}
