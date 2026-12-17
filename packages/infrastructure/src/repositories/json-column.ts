import { createLogThrottle, log } from '../logger.ts';

// 同一列的坏数据一分钟只记一条，避免列表查询把日志刷满
const corruptThrottle = createLogThrottle(60 * 1000);

/**
 * 读取数据库里的 JSON 列。空值（null、undefined、空串）返回 fallback；已是对象的（PG 的 jsonb）原样返回；
 * 字符串解析失败也返回 fallback，但记一条 warn data.json_corrupt（列名、长度、解析错误），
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
