import type { DbClient } from '../../db/src/sqlite/connection.ts';
import type { AuditEntryInput } from '../../domain/src/ports/audit.ts';

export function recordAuditLog(db: DbClient, entry: AuditEntryInput): void {
  db.prepare(
    `INSERT INTO business_audit_log
      (trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot, client_ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.traceId,
    entry.actorId ?? null,
    entry.actorRole,
    entry.action,
    entry.targetType,
    entry.targetId,
    entry.reason ?? null,
    JSON.stringify(entry.diffSnapshot ?? {}),
    entry.clientIp ?? null,
  );
}
