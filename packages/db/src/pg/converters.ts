/**
 * Deterministic SQLite <-> PostgreSQL 17 conversion helpers and pg_dump version parser.
 * Pure TypeScript so unit tests can verify bidirectional semantics without a live PG daemon.
 */

export const V5_TABLE_TOPOLOGY = [
  // Domain A: 基础支撑、模型管理与双层权限 (8 tables)
  'sys_user',
  'sys_session',
  'sys_config',
  'sys_dict',
  'sys_notification',
  'business_audit_log',
  'ai_model_config',
  'ai_agent_route',
  // Domain B: 极简业务骨架 (4 tables + v6 project_batch)
  'stage_definition',
  'project_batch',
  'project',
  'project_member',
  'activity',
  // Domain C: 评审体系、分支链表执行与 AI 编译追踪 (7 tables + v6 review_kind、review)
  // v7：删除 review_submission_item，新增 review_execution_objective
  'rubric',
  'review_kind',
  'review',
  // v7.4：评审编号计数
  'review_code_seq',
  'review_activity_spec',
  'review_execution',
  'review_execution_expert',
  'review_submission',
  'review_execution_objective',
  'agent_run_trace',
  // v6 第 4 步：通用任务与分派
  'task',
  'task_project',
  // v6 第 6 步：看板 AI 分析存档
  'dashboard_analysis',
] as const;

export const SERIAL_IDENTITY_TABLES = ['business_audit_log'] as const;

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

/** SQLite 自带的时间写法：`datetime('now')` / `CURRENT_TIMESTAMP` 产生的 UTC 时间，不带时区标记。 */
const SQLITE_UTC_TEXT = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/;

/**
 * 把 SQLite 里存的时间文本统一成 ISO 8601 UTC（`2026-12-17T03:00:00.000Z`），与 PostgreSQL 仓储的输出一致。
 *
 * SQLite 的 `datetime('now')` 与列默认值 `CURRENT_TIMESTAMP` 写的是 `YYYY-MM-DD HH:MM:SS`（UTC，但不带 Z），
 * 应用层写入的过期时间等是 `toISOString()`。不带时区的文本交给 `new Date()` 会按本机时区解析，
 * 在东京时区差 9 小时，所以读出时一律在这里补上 UTC 再转成 ISO；不是时间的文本原样返回。
 */
export function sqliteTimeToIso(raw: string): string;
export function sqliteTimeToIso(raw: string | null | undefined): string | null;
export function sqliteTimeToIso(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const d = new Date(SQLITE_UTC_TEXT.test(trimmed) ? `${trimmed.replace(' ', 'T')}Z` : trimmed);
  return Number.isNaN(d.getTime()) ? trimmed : d.toISOString();
}

export function sqliteTextToPgTimestamp(raw: string | null | undefined): string | null {
  return sqliteTimeToIso(raw);
}

export function pgTimestampToSqliteUtc(val: Date | string | null | undefined): string | null {
  if (val === null || val === undefined) return null;
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) {
    return typeof val === 'string' ? val : null;
  }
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

/**
 * 把 postgres.js 读出的 jsonb 值（已解析成 JS 值）写成 SQLite 的 JSON 文本。
 * 顶层是字符串的 jsonb（如 "2026-12-17"）也要 JSON.stringify，否则写进 SQLite 的是不带引号的裸文本，
 * 读回时解析失败、退回默认值。
 */
export function jsonValueToSqliteText(val: unknown, fallbackText = '{}'): string {
  if (val === null || val === undefined) return fallbackText;
  return JSON.stringify(val);
}

export function parsePgDumpMajorVersion(versionOutput: string): number | null {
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
