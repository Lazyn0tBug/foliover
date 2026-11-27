/**
 * Deterministic SQLite <-> PostgreSQL 17 conversion helpers and pg_dump version parser.
 * Pure TypeScript so unit tests can verify bidirectional semantics without a live PG daemon.
 */

export const V1_TABLE_TOPOLOGY = [
  // Domain A
  'sys_user',
  'sys_session',
  'sys_config',
  'sys_dict',
  'sys_notification',
  'business_audit_log',
  'ai_model_config',
  'ai_agent_route',
  // Domain B (process & review)
  'skill_package',
  'stage_definition',
  'stage_review_binding',
  'project',
  'project_member',
  'project_node',
  'review_task',
  'review_round',
  'review_round_expert',
  'review_submission',
  'review_score_item',
  'artifact',
  'review_round_artifact',
  'async_job',
  'domain_event_outbox',
  // Domain C (Agent Harness)
  'agent_run_trace',
  'agent_eval_case',
  'agent_eval_run',
] as const;

export const SERIAL_IDENTITY_TABLES = [
  'business_audit_log',
  'review_score_item',
  'async_job',
  'domain_event_outbox',
] as const;

export function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return fallback;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

export function sqliteTextToPgTimestamp(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS' in UTC
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(trimmed)) {
    return trimmed.replace(' ', 'T') + 'Z';
  }
  const d = new Date(trimmed);
  if (!Number.isNaN(d.getTime())) {
    return d.toISOString();
  }
  return trimmed;
}

export function pgTimestampToSqliteUtc(val: Date | string | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) {
    return typeof val === 'string' ? val : null;
  }
  // Format as UTC 'YYYY-MM-DD HH:MM:SS' matching SQLite datetime('now')
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export function toIsoString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

export function toIsoStringRequired(val: unknown): string {
  return toIsoString(val) ?? '';
}

export function sqliteIntToBoolean(val: unknown): boolean {
  return Boolean(Number(val));
}

export function booleanToSqliteInt(val: unknown): number {
  return val ? 1 : 0;
}

export function jsonValueToSqliteText(val: unknown, fallbackText = '{}'): string {
  if (val === null || val === undefined) return fallbackText;
  if (typeof val === 'string') return val;
  return JSON.stringify(val);
}

export function parsePgDumpMajorVersion(versionOutput: string): number | null {
  // e.g. "pg_dump (PostgreSQL) 17.4" or "pg_dump (PostgreSQL) 16.8 (Debian ...)"
  const match = versionOutput.match(/pg_dump\s+\([^)]+\)\s+(\d+)(?:\.\d+)?/i);
  if (!match) return null;
  const major = Number(match[1]);
  return Number.isInteger(major) ? major : null;
}

export function parseServerMajorVersionNum(serverVersionNum: number | string): number | null {
  const num = Number(serverVersionNum);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.floor(num / 10000);
}
