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
 * 统一事件事实发射器（DOC-04 §3.4、DOC-10 §5.6）：
 * 按「业务域 vs 技术/配置域」严格分轨，用 TypeScript 类型系统在编译期直接约束，不靠事后脚本补救：
 * 1. `emitWorkflowFact`（业务域）：按本体对象判别联合类型强制提供对应层级的坐标（如项目级对象必填
 *    `projectId`，任务/评审级必填 `projectSetId`），单事务原子写审计事实并经 `publishDomainEvent`
 *    挂靠同源 `eventId` 投递站内通知；
 * 2. `emitGovernanceFact`（技术/配置域）：用于账号、AI 模型、系统参数、模板目录、备份维护等全局配置变更，
 *    与业务本体显式解耦（坐标恒为 null）。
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

/** 项目级本体对象：编译期强制要求提供 `coordinates.projectId` */
export type ProjectScopedObjectType =
  | 'Project'
  | 'ProjectTermination'
  | 'ReviewRound'
  | 'ReviewItem'
  | 'Score'
  | 'Material'
  | 'CheckRecord';

/** 项目集/任务级本体对象：编译期强制要求提供 `coordinates.projectSetId` */
export type ProjectSetScopedObjectType =
  | 'ProjectSet'
  | 'Task'
  | 'MetaTask'
  | 'Review'
  | 'CheckRound';

/** 资产库级本体对象：可挂靠来源项目，也可独立登记 */
export type AssetScopedObjectType = 'Capability' | 'Achievement';

export type WorkflowFactObjectType =
  | ProjectScopedObjectType
  | ProjectSetScopedObjectType
  | AssetScopedObjectType;

export type WorkflowFactScope =
  | {
      objectType: ProjectScopedObjectType;
      coordinates: {
        projectId: string;
        projectSetId?: string | null;
        taskId?: string | null;
      };
    }
  | {
      objectType: ProjectSetScopedObjectType;
      coordinates: {
        projectSetId: string | null;
        projectId?: string | null;
        taskId?: string | null;
      };
    }
  | {
      objectType: AssetScopedObjectType;
      coordinates: {
        projectSetId?: string | null;
        projectId?: string | null;
        taskId?: string | null;
      };
    };

/**
 * 禁止误放入公开分区的评审分数与判定敏感键（编译期防呆）。
 * 约定（DOC-04 §3.4）：新增任何敏感业务事实字段时，须同步补充此枚举，并在
 * `packages/domain/tests/audit-policy.test.ts` 中覆盖对应的脱敏回归测试。
 */
export type ForbiddenPublicFactKey =
  | 'score'
  | 'scores'
  | 'totalScore'
  | 'finalScore'
  | 'overallScore'
  | 'outcome'
  | 'failedPassItemIds';

export type PublicFactPayload = Record<string, unknown> & {
  [K in ForbiddenPublicFactKey]?: never;
};

export type WorkflowFactInput = WorkflowFactScope & {
  /** 标准本体动作名（对齐 packages/ontology，如 confirmReview / createProject） */
  ontologyAction: string;
  /** 主体对象 ID */
  objectId: string;
  /** 业务审计动作码 */
  action: string;
  /** 兼容展示的目标类型（默认等于 objectType） */
  targetType?: string;
  reason?: string | null;
  /** 公开事实字段（对所有有权限观看者安全；编译期禁止放入分值与评审结论键） */
  publicFact?: PublicFactPayload;
  /** 敏感事实字段（分值、评审结论等，SYS_ADMIN 盲视时确定性裁剪） */
  sensitiveFact?: Record<string, unknown>;
  /** 可选：兼容旧 diffSnapshot 消费方 */
  diffSnapshot?: Record<string, unknown>;
  /** 可选：同源站内通知投递（经 DomainEventBus 派发） */
  notify?: WorkflowFactNotification;
};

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
    projectSetId: input.coordinates.projectSetId ?? null,
    projectId: input.coordinates.projectId ?? null,
    taskId: input.coordinates.taskId ?? null,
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

/**
 * 技术/平台配置域留痕输入（无项目归属的全局配置、账号、模型、模板与运维操作）。
 */
export interface GovernanceFactInput {
  targetType: string;
  targetId: string;
  action: string;
  reason?: string | null;
  /** 公开配置变更摘要（严禁包含口令、密钥、Token） */
  detail?: Record<string, unknown>;
}

export async function emitGovernanceFact(
  tx: Pick<RepositoryBundle, 'audit'>,
  ctx: Pick<UseCaseContext, 'traceId' | 'actor' | 'clientIp'>,
  input: GovernanceFactInput,
): Promise<number> {
  const detail = input.detail ?? {};
  return tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: actorRoleOf(ctx.actor),
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    ontologyAction: null,
    objectType: null,
    projectSetId: null,
    projectId: null,
    taskId: null,
    reason: input.reason ?? null,
    diffSnapshot: detail,
    fact: { public: detail },
    clientIp: ctx.clientIp,
  });
}
