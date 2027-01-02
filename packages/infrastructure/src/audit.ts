import type { DbClient } from '../../db/src/sqlite/connection.ts';
import type { AuditEntryInput } from '../../domain/src/ports/audit.ts';

function stringField(obj: Record<string, unknown> | undefined, key: string): string | null {
  const v = obj?.[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

/**
 * 零 SQL 坐标提取（DOC-04 §5.3、E3）：
 * 优先取写入方显式传入的三维坐标（`emitWorkflowFact`），其次从结构化事实 `fact.public`
 * 或 `diffSnapshot` 及单实体 `targetType` 提取，彻底消除双栈 17 表反查胶水 SQL。
 */
export function extractAuditCoordinates(entry: AuditEntryInput): {
  projectSetId: string | null;
  projectId: string | null;
  taskId: string | null;
} {
  const pub = entry.fact?.public;
  let projectSetId =
    entry.projectSetId ??
    stringField(pub, 'projectSetId') ??
    stringField(entry.diffSnapshot, 'projectSetId') ??
    (entry.targetType === 'PROJECT_SET' ? entry.targetId : null);
  let projectId =
    entry.projectId ??
    stringField(pub, 'projectId') ??
    stringField(entry.diffSnapshot, 'projectId') ??
    (entry.targetType === 'PROJECT' ? entry.targetId : null);
  let taskId =
    entry.taskId ??
    stringField(pub, 'taskId') ??
    stringField(entry.diffSnapshot, 'taskId') ??
    (entry.targetType === 'PROJECT_SET_TASK' ||
    entry.targetType === 'MATERIAL_LIST' ||
    entry.targetType === 'CHECK_TASK'
      ? entry.targetId
      : null);

  if (entry.targetType === 'TASK_ITEM' && entry.targetId.includes(':')) {
    const [tid, pid] = entry.targetId.split(':');
    if (!taskId && tid) taskId = tid;
    if (!projectId && pid) projectId = pid;
  }

  return {
    projectSetId: projectSetId ?? null,
    projectId: projectId ?? null,
    taskId: taskId ?? null,
  };
}

export function recordAuditLog(db: DbClient, entry: AuditEntryInput): number {
  const ctx = extractAuditCoordinates(entry);
  const res = db
    .prepare(
      `INSERT INTO business_audit_log
        (trace_id, actor_id, actor_role, action, target_type, target_id, ontology_action, object_type, project_set_id, project_id, task_id, reason, diff_snapshot, fact_json, client_ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      entry.traceId,
      entry.actorId ?? null,
      entry.actorRole,
      entry.action,
      entry.targetType,
      entry.targetId,
      entry.ontologyAction ?? null,
      entry.objectType ?? null,
      ctx.projectSetId,
      ctx.projectId,
      ctx.taskId,
      entry.reason ?? null,
      JSON.stringify(entry.diffSnapshot ?? {}),
      JSON.stringify(entry.fact ?? {}),
      entry.clientIp ?? null,
    );
  return Number(res.lastInsertRowid);
}
