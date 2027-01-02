import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import type { DomainEventType } from '../../domain/src/notifications/events.ts';
import type { AuditFactPayload } from '../../domain/src/ports/audit.ts';
import type {
  NotificationPorts,
  RepositoryBundle,
} from '../../domain/src/ports/repository-context.ts';
import type { UseCaseContext } from './context.ts';
import { publishDomainEvent } from './domain-events.ts';

/**
 * 统一本体事务事实发射器（DOC-04 §5.3、DOC-06 §3）：
 * 单次事务完成时调用一次 `emitWorkflowFact`，在当前数据库事务内原子完成：
 * 1. 按标准本体坐标（ontologyAction / objectType / projectSetId / projectId / taskId）与
 *    显式分区事实（{ public, sensitive? }）写入不可篡改审计表；
 * 2. 若声明了通知投递策略，经 `publishDomainEvent` 挂靠同一 `eventId` 投递站内通知。
 */
export interface WorkflowFactNotification {
  eventType?: DomainEventType;
  recipientIds: readonly string[];
  category: string;
  title: string;
  content: string;
  targetUrl: string;
  refEntityId?: string | null;
  /** 默认排除当前操作人本人；设为 true 时保留 */
  includeActor?: boolean;
}

export interface WorkflowFactInput {
  /** 标准本体动作名（对齐 packages/ontology，如 confirmReview / createProject） */
  ontologyAction: string;
  /** 标准本体对象名（对齐 packages/ontology，如 Project / ReviewRound / Material） */
  objectType: string;
  /** 主体对象 ID */
  objectId: string;
  /** 业务审计动作码 */
  action: string;
  /** 兼容展示的目标类型（默认等于 objectType） */
  targetType?: string;
  /** 本体上下文坐标（直接由事务传入，免除事后反查） */
  coordinates?: {
    projectSetId?: string | null;
    projectId?: string | null;
    taskId?: string | null;
  };
  reason?: string | null;
  /** 公开事实字段（对所有有权限观看者安全） */
  publicFact?: Record<string, unknown>;
  /** 敏感事实字段（分值、评审结论等，SYS_ADMIN 盲视时确定性裁剪） */
  sensitiveFact?: Record<string, unknown>;
  /** 可选：兼容旧 diffSnapshot 消费方 */
  diffSnapshot?: Record<string, unknown>;
  /** 可选：同源站内通知投递（经 DomainEventBus 派发） */
  notify?: WorkflowFactNotification;
}

export async function emitWorkflowFact(
  tx: Pick<RepositoryBundle, 'audit'> & NotificationPorts,
  ctx: Pick<UseCaseContext, 'traceId' | 'actor' | 'clientIp'>,
  input: WorkflowFactInput,
): Promise<number> {
  const fact: AuditFactPayload = {
    ...(input.publicFact ? { public: input.publicFact } : {}),
    ...(input.sensitiveFact ? { sensitive: input.sensitiveFact } : {}),
  };
  const mergedSnapshot = input.diffSnapshot ?? {
    ...input.publicFact,
    ...input.sensitiveFact,
  };

  const eventId = await tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: actorRoleOf(ctx.actor),
    action: input.action,
    targetType: input.targetType ?? input.objectType,
    targetId: input.objectId,
    ontologyAction: input.ontologyAction,
    objectType: input.objectType,
    projectSetId: input.coordinates?.projectSetId ?? null,
    projectId: input.coordinates?.projectId ?? null,
    taskId: input.coordinates?.taskId ?? null,
    reason: input.reason ?? null,
    diffSnapshot: mergedSnapshot,
    fact,
    clientIp: ctx.clientIp,
  });

  if (input.notify && input.notify.recipientIds.length > 0) {
    await publishDomainEvent(tx, {
      type: input.notify.eventType ?? 'WORKFLOW_FACT_EMITTED',
      notification: {
        recipientIds: input.notify.recipientIds,
        excludeActorId: input.notify.includeActor ? undefined : ctx.actor.id,
        category: input.notify.category,
        title: input.notify.title,
        content: input.notify.content,
        targetUrl: input.notify.targetUrl,
        refEntityId: input.notify.refEntityId ?? input.objectId,
        eventId,
      },
    });
  }

  return eventId;
}
