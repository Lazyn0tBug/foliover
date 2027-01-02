import type { DbClient } from '../../db/src/sqlite/connection.ts';
import type { AuditEntryInput } from '../../domain/src/ports/audit.ts';

function stringField(obj: Record<string, unknown> | undefined, key: string): string | null {
  const v = obj?.[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

/** 自动补全审计条目的业务归属（projectSetId / projectId），优先显式入参，其次 diffSnapshot，最后按目标实体反查 */
function resolveAuditContextSqlite(
  db: DbClient,
  entry: AuditEntryInput,
): { projectSetId: string | null; projectId: string | null } {
  let projectSetId = entry.projectSetId ?? stringField(entry.diffSnapshot, 'projectSetId');
  let projectId = entry.projectId ?? stringField(entry.diffSnapshot, 'projectId');

  const queryOne = (sql: string, param: string) =>
    db.prepare(sql).get(param) as
      | { project_set_id?: string | null; project_id?: string | null }
      | undefined;

  if (!projectSetId || !projectId) {
    let row: { project_set_id?: string | null; project_id?: string | null } | undefined;
    switch (entry.targetType) {
      case 'PROJECT_SET':
        projectSetId = projectSetId ?? entry.targetId;
        break;
      case 'PROJECT':
        projectId = projectId ?? entry.targetId;
        row = queryOne(`SELECT project_set_id FROM project WHERE id = ?`, entry.targetId);
        break;
      case 'PROJECT_SET_TASK':
      case 'MATERIAL_LIST':
      case 'CHECK_TASK':
        row = queryOne(`SELECT project_set_id FROM task WHERE id = ?`, entry.targetId);
        break;
      case 'META_TASK':
        row = queryOne(
          `SELECT t.project_set_id FROM meta_task m JOIN task t ON t.id = m.task_id WHERE m.id = ?`,
          entry.targetId,
        );
        break;
      case 'TASK_ITEM': {
        const [taskId, pid] = entry.targetId.split(':');
        if (!projectId && pid) projectId = pid;
        if (taskId) {
          row = queryOne(`SELECT project_set_id FROM task WHERE id = ?`, taskId);
        }
        break;
      }
      case 'REVIEW':
        row = queryOne(
          `SELECT t.project_set_id FROM review r JOIN task t ON t.id = r.task_id WHERE r.id = ?`,
          entry.targetId,
        );
        break;
      case 'REVIEW_SESSION':
        row = queryOne(
          `SELECT t.project_set_id FROM review_session s JOIN review r ON r.id = s.review_id JOIN task t ON t.id = r.task_id WHERE s.id = ?`,
          entry.targetId,
        );
        break;
      case 'REVIEW_EXECUTION':
      case 'REVIEW_ROUND':
        row = queryOne(
          `SELECT ri.project_id, p.project_set_id FROM review_execution e JOIN review_item ri ON ri.id = e.review_item_id JOIN project p ON p.id = ri.project_id WHERE e.id = ?`,
          entry.targetId,
        );
        break;
      case 'REVIEW_SUBMISSION':
        row = queryOne(
          `SELECT ri.project_id, p.project_set_id FROM review_submission s JOIN review_execution e ON e.id = s.execution_id JOIN review_item ri ON ri.id = e.review_item_id JOIN project p ON p.id = ri.project_id WHERE s.id = ?`,
          entry.targetId,
        );
        break;
      case 'TASK':
        row = queryOne(
          `SELECT t.project_set_id FROM review_assignment ra JOIN review r ON r.id = ra.source_id JOIN task t ON t.id = r.task_id WHERE ra.id = ? AND ra.source_type = 'REVIEW'`,
          entry.targetId,
        );
        break;
      case 'MATERIAL':
        row = queryOne(
          `SELECT m.project_id, p.project_set_id FROM material m JOIN project p ON p.id = m.project_id WHERE m.id = ?`,
          entry.targetId,
        );
        break;
      case 'CHECK_ROUND':
        row = queryOne(
          `SELECT t.project_set_id FROM check_round cr JOIN task t ON t.id = cr.task_id WHERE cr.id = ?`,
          entry.targetId,
        );
        break;
      case 'CHECK_RECORD':
        row = queryOne(
          `SELECT rec.project_id, p.project_set_id FROM check_record rec JOIN project p ON p.id = rec.project_id WHERE rec.id = ?`,
          entry.targetId,
        );
        break;
      case 'CAPABILITY_LIST':
        row = queryOne(
          `SELECT cl.project_id, p.project_set_id FROM capability_list cl JOIN project p ON p.id = cl.project_id WHERE cl.id = ?`,
          entry.targetId,
        );
        break;
      case 'CAPABILITY_LIST_ENTRY':
        row = queryOne(
          `SELECT cl.project_id, p.project_set_id FROM capability_list_entry cle JOIN capability_list cl ON cl.id = cle.list_id JOIN project p ON p.id = cl.project_id WHERE cle.id = ?`,
          entry.targetId,
        );
        break;
      case 'CAPABILITY':
        row = queryOne(
          `SELECT c.source_project_id AS project_id, p.project_set_id FROM capability c JOIN project p ON p.id = c.source_project_id WHERE c.id = ?`,
          entry.targetId,
        );
        break;
      case 'ACHIEVEMENT':
        row = queryOne(
          `SELECT a.source_project_id AS project_id, p.project_set_id FROM achievement a JOIN project p ON p.id = a.source_project_id WHERE a.id = ?`,
          entry.targetId,
        );
        break;
      default:
        break;
    }
    if (row) {
      projectSetId = projectSetId ?? row.project_set_id ?? null;
      projectId = projectId ?? row.project_id ?? null;
    }
  }

  if (projectId && !projectSetId) {
    const p = queryOne(`SELECT project_set_id FROM project WHERE id = ?`, projectId);
    projectSetId = p?.project_set_id ?? null;
  }

  return { projectSetId: projectSetId ?? null, projectId: projectId ?? null };
}

export function recordAuditLog(db: DbClient, entry: AuditEntryInput): number {
  const ctx = resolveAuditContextSqlite(db, entry);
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
      entry.taskId ?? null,
      entry.reason ?? null,
      JSON.stringify(entry.diffSnapshot ?? {}),
      JSON.stringify(entry.fact ?? {}),
      entry.clientIp ?? null,
    );
  return Number(res.lastInsertRowid);
}
