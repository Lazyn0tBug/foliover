import { createLogThrottle, log } from '../logger.ts';

// 同一列的坏数据一分钟只记一条，避免列表查询把日志刷满
const corruptThrottle = createLogThrottle(60 * 1000);

/**
 * 读取 SQLite 里以 TEXT 存放的 JSON 列。空值（null、undefined、空串）返回 fallback；
 * 已是对象的原样返回；字符串解析失败也返回 fallback，但记一条 warn data.json_corrupt（列名、长度、解析错误），
 * 不再悄悄吞掉：坏数据要能被发现。日志里不写列的原文，避免把业务数据或敏感内容带进日志。
 */
export function parseJsonColumn<T>(column: string, raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed) as T;
  } catch (err) {
    const { emit, suppressed } = corruptThrottle(column);
    if (emit) {
      log.warn('data.json_corrupt', {
        column,
        length: trimmed.length,
        suppressedSinceLast: suppressed,
        err,
      });
    }
    return fallback;
  }
}

/**
 * 读取 PostgreSQL 的 jsonb 列。postgres.js 取数时已把 jsonb 解析成 JS 值，所以这里不再 JSON.parse：
 * jsonb 顶层是字符串时（如 sys_config 里存的日期 "2026-12-17"）拿到的就是 JS 字符串本身，
 * 若再交给 parseJsonColumn 解析会失败并退回默认值，还会误报 data.json_corrupt。
 * jsonb 写入时已由数据库校验格式，不存在「坏数据」，所以只处理空值。
 */
export function readJsonbColumn<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  return raw as T;
}
