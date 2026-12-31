import { describe, expect, test } from 'bun:test';
import {
  createDomainEventBus,
  resolveNotificationRecipients,
  type DomainEvent,
} from '../src/notifications/events.ts';

describe('DomainEventBus', () => {
  test('publishes events to all subscribers in order', async () => {
    const bus = createDomainEventBus<{ log: string[] }>();
    bus.subscribe(async (tx, e) => {
      tx.log.push(`s1:${e.type}`);
    });
    bus.subscribe(async (tx, e) => {
      tx.log.push(`s2:${e.notification.title}`);
    });
    const tx = { log: [] as string[] };
    const event: DomainEvent = {
      type: 'PROJECT_DELIVERED',
      notification: {
        recipientIds: ['u1', 'u2'],
        category: 'SYSTEM',
        title: '已交付',
        content: '内容',
        targetUrl: '/projects/p1',
      },
    };
    await bus.publish(tx, event);
    expect(tx.log).toEqual(['s1:PROJECT_DELIVERED', 's2:已交付']);
  });

  test('resolveNotificationRecipients deduplicates, drops blanks, and excludes actor', () => {
    expect(resolveNotificationRecipients(['u1', '', 'u2', 'u1', 'u3'], 'u2')).toEqual(['u1', 'u3']);
  });
});
