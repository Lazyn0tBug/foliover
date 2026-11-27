import type { DbClient } from '../../db/src/schema.ts';

export interface AuditEntryInput {
  traceId: string;
  actorId?: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  diffSnapshot?: Record<string, unknown>;
  clientIp?: string | null;
}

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

export function enqueueOutboxEvent(
  db: DbClient,
  params: {
    eventType: string;
    aggregateType: string;
    aggregateId: string;
    payload: Record<string, unknown>;
  },
): void {
  db.prepare(
    `INSERT INTO domain_event_outbox (event_type, aggregate_type, aggregate_id, payload_json)
     VALUES (?, ?, ?, ?)`,
  ).run(
    params.eventType,
    params.aggregateType,
    params.aggregateId,
    JSON.stringify(params.payload),
  );
}
