/**
 * 领域事件与轻量事件总线（DOC-04 §1.1）：
 * 业务用例只发布领域事件，不直接拼装站内通知落库；通知订阅者统一解析去重并投递，
 * 实现业务编排与通知服务的彻底解耦。事件在调用方事务内同步派发，保持与业务变更的原子性。
 */

export type DomainEventType =
  | 'PROJECT_TERMINATED'
  | 'INITIATION_DECIDED'
  | 'PROJECT_DELIVERED'
  | 'META_TASK_NOTIFIED'
  | 'MATERIAL_LIST_UPDATED'
  | 'CHECK_CONFIRMED'
  | 'EXPERT_DISPATCHED'
  | 'REVIEW_SESSION_NOTIFIED'
  | 'REVIEW_SCORING_STARTED'
  | 'REVIEW_ALL_SUBMITTED'
  | 'REVIEW_EXPERT_REPLACED'
  | 'REVIEW_ROUND_REVOKED'
  | 'REVIEW_ROUND_CONFIRMED'
  | 'WORKFLOW_FACT_EMITTED';

export interface NotificationPayload {
  recipientIds: readonly string[];
  /** 可选：排除操作人自身 */
  excludeActorId?: string;
  category: string;
  title: string;
  content: string;
  targetUrl: string;
  refEntityId?: string | null;
  /** 触发该通知的本体事务事实 ID（business_audit_log.id） */
  eventId?: number | null;
}

export interface DomainEvent {
  readonly type: DomainEventType;
  readonly notification: NotificationPayload;
}

export type DomainEventHandler<Tx> = (tx: Tx, event: DomainEvent) => Promise<void>;

export interface DomainEventBus<Tx> {
  subscribe(handler: DomainEventHandler<Tx>): void;
  publish(tx: Tx, event: DomainEvent): Promise<void>;
}

export function createDomainEventBus<Tx>(): DomainEventBus<Tx> {
  const handlers: DomainEventHandler<Tx>[] = [];
  return {
    subscribe(handler) {
      handlers.push(handler);
    },
    async publish(tx, event) {
      for (const handler of handlers) {
        await handler(tx, event);
      }
    },
  };
}

/** 规整通知接收人：去重、去空并按需排除操作人 */
export function resolveNotificationRecipients(
  recipientIds: readonly string[],
  excludeActorId?: string,
): string[] {
  const out = new Set<string>();
  for (const id of recipientIds) {
    if (!id || id === excludeActorId) continue;
    out.add(id);
  }
  return [...out];
}
