import { readJsonb, safeParseJson } from '../../../data-io/src/json/index.ts';
import { createLogThrottle, log } from '../logger.ts';

// 同一列的坏数据一分钟只记一条，避免列表查询把日志刷满
const corruptThrottle = createLogThrottle(60 * 1000);

/**
 * 读取 SQLite 里以 TEXT 存放的 JSON 列。委托给 packages/data-io/json 的 safeParseJson，
 * 解析失败时按列限流记录 warn data.json_corrupt（不记录原文）。
 */
export function parseJsonColumn<T>(column: string, raw: unknown, fallback: T): T {
  return safeParseJson(raw, fallback, {
    onCorrupt: ({ length, error }) => {
      const { emit, suppressed } = corruptThrottle(column);
      if (emit) {
        log.warn('data.json_corrupt', {
          column,
          length,
          suppressedSinceLast: suppressed,
          err: error,
        });
      }
    },
  });
}

/**
 * 读取 PostgreSQL 的 jsonb 列（postgres.js 已反序列化，不做二次 JSON.parse）。
 */
export function readJsonbColumn<T>(raw: unknown, fallback: T): T {
  return readJsonb(raw, fallback);
}
