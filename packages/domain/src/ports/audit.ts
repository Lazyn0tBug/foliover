// 业务审计日志的仓储接口。

export interface AuditEntryInput {
  traceId: string;
  actorId?: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  projectSetId?: string | null;
  projectId?: string | null;
  reason?: string | null;
  diffSnapshot?: Record<string, unknown>;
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
  projectSetId?: string | null;
  projectId?: string | null;
  reason?: string | null;
  diffSnapshot: Record<string, unknown>;
  clientIp?: string | null;
  createdAt: string;
}

/** 业务审计日志（business_audit_log）：写入与分页查询。 */
export interface AuditRepository {
  recordAuditLog(entry: AuditEntryInput): Promise<void>;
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
