// 业务审计日志的仓储接口。

/** 受控结构化事务事实载荷：显式区分公开事实与敏感分区（供确定性脱敏） */
export interface AuditFactPayload {
  public?: Record<string, unknown>;
  sensitive?: Record<string, unknown>;
}

export interface AuditEntryInput {
  traceId: string;
  actorId?: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  /** 本体标准动作名（对齐 packages/ontology，如 confirmReview / completeMetaTask） */
  ontologyAction?: string | null;
  /** 本体标准对象名（对齐 packages/ontology，如 Project / Task / ReviewRound） */
  objectType?: string | null;
  projectSetId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
  reason?: string | null;
  diffSnapshot?: Record<string, unknown>;
  /** 受控结构化事实（{ public, sensitive? }） */
  fact?: AuditFactPayload;
  clientIp?: string | null;
}

export interface AuditLogItemRecord {
  id: number;
  traceId: string;
  actorId?: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  ontologyAction?: string | null;
  objectType?: string | null;
  projectSetId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
  reason?: string | null;
  diffSnapshot: Record<string, unknown>;
  fact: AuditFactPayload;
  clientIp?: string | null;
  createdAt: string;
}

/** 业务审计日志（business_audit_log）：写入（返回自增事件 ID）与分页查询。 */
export interface AuditRepository {
  recordAuditLog(entry: AuditEntryInput): Promise<number>;
  listAuditLogs(filter: {
    action?: string;
    targetType?: string;
    targetId?: string;
    projectSetId?: string;
    projectId?: string;
    projectIds?: readonly string[];
    beforeId?: number;
    /** 游标分页无需总条数时跳过 SELECT COUNT(*) */
    skipCount?: boolean;
    page: number;
    pageSize: number;
  }): Promise<{ items: AuditLogItemRecord[]; total: number }>;
}
