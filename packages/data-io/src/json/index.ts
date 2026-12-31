import type { z } from 'zod';

/**
 * 通用 JSON 基础原语（DOC-10-COMMON-CAPABILITIES §3）：
 * 纯函数实现、零业务与运行时依赖，供 domain / db / infrastructure / apps 共用。
 */

export interface SafeParseJsonOptions {
  /** 解析失败时回调（不含原始字符串，避免敏感内容进入日志） */
  onCorrupt?: (info: { length: number; error: unknown }) => void;
}

/**
 * 安全解析 JSON 文本（如 SQLite TEXT JSON 列、配置串或外部文本）。
 * - `null` / `undefined` / 空白字符串返回 `fallback`；
 * - 已是非字符串的值直接按 `T` 返回；
 * - 解析失败时触发 `onCorrupt` 并返回 `fallback`。
 */
export function safeParseJson<T>(raw: unknown, fallback: T, opts?: SafeParseJsonOptions): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch (error) {
    opts?.onCorrupt?.({ length: trimmed.length, error });
    return fallback;
  }
}

/**
 * 读取 PostgreSQL `jsonb` 列（驱动已反序列化为 JS 值）。
 * 不做二次 `JSON.parse`，避免顶层字符串被误判为损坏数据；仅对 `null`/`undefined` 回退。
 */
export function readJsonb<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  return raw as T;
}

export type ParseJsonSchemaResult<T> =
  | { ok: true; data: T }
  | { ok: false; parseError?: unknown; issues: readonly z.core.$ZodIssue[] };

/**
 * 解析并按 Zod Schema 校验 JSON（支持字符串或已解析对象）。
 * 不抛异常，返回结构化成功/失败结果，便于导入预览、受控扩展列读取与错误定位。
 */
export function parseJsonWithSchema<T>(
  raw: unknown,
  schema: z.ZodType<T>,
): ParseJsonSchemaResult<T> {
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { ok: false, issues: [] };
    }
    try {
      candidate = JSON.parse(trimmed);
    } catch (parseError) {
      return { ok: false, parseError, issues: [] };
    }
  }
  const parsed = schema.safeParse(candidate);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }
  return { ok: false, issues: parsed.error.issues };
}

export interface MergeJsonPatchOptions {
  /** 为 true 时，`patch` 中值为 `null` 的键从结果对象中删除（默认保留 `null`） */
  deleteOnNull?: boolean;
}

const FORBIDDEN_PATCH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * 对受控 JSON 对象做浅层局部合并并经 Zod Schema 校验。
 * - `patch` 中值为 `undefined` 的键跳过，不覆盖原值；
 * - 忽略 `__proto__` / `constructor` / `prototype` 键，防止原型污染；
 * - 返回经 `schema.parse` 校验后的新对象，不修改入参 `base`。
 */
export function mergeJsonPatch<T extends Record<string, unknown>>(
  base: T,
  patch: Record<string, unknown>,
  schema: z.ZodType<T>,
  opts?: MergeJsonPatchOptions,
): T {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || FORBIDDEN_PATCH_KEYS.has(key)) continue;
    if (value === null && opts?.deleteOnNull) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return schema.parse(merged);
}

function normalizeForStableStringify(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  const maybeToJson = (value as { toJSON?: unknown }).toJSON;
  if (typeof maybeToJson === 'function') {
    return normalizeForStableStringify((maybeToJson as () => unknown).call(value));
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForStableStringify(item));
  }
  const obj = value as Record<string, unknown>;
  const sorted = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v !== undefined) {
      sorted[key] = normalizeForStableStringify(v);
    }
  }
  return sorted;
}

/**
 * 确定性 JSON 序列化（递归按键名升序排列，尊重 Date / `.toJSON()`），用于内容哈希、幂等比对与快照 diff。
 * 顶层 `undefined` 序列化为 `'null'`，保证返回值始终为合法 JSON 字符串。
 */
export function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeForStableStringify(value)) ?? 'null';
}

export const DEFAULT_SENSITIVE_KEYS: readonly string[] = [
  'password',
  'passwordhash',
  'apikey',
  'api_key',
  'secret',
  'token',
  'authorization',
  'cookie',
];

/**
 * 递归脱敏敏感键（大小写不敏感，键名包含敏感词即替换为 `mask`），用于审计、错误上报与 AI Trace。
 */
export function redactJson(
  value: unknown,
  sensitiveKeys: readonly string[] = DEFAULT_SENSITIVE_KEYS,
  mask = '[REDACTED]',
): unknown {
  const needles = sensitiveKeys.map((k) => k.toLowerCase());
  const isSensitive = (key: string) => {
    const lower = key.toLowerCase();
    return needles.some((n) => lower.includes(n));
  };

  const walk = (node: unknown, ancestors: WeakSet<object>): unknown => {
    if (node === null || typeof node !== 'object') return node;
    if (ancestors.has(node)) return '[CIRCULAR]';
    ancestors.add(node);
    try {
      if (Array.isArray(node)) {
        return node.map((item) => walk(item, ancestors));
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = isSensitive(k) ? mask : walk(v, ancestors);
      }
      return out;
    } finally {
      ancestors.delete(node);
    }
  };

  return walk(value, new WeakSet());
}
