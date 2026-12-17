// 日期键与文件名时间戳：集中在一处，避免各处手写补零拼接。

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 本地时区的日期键 `YYYY-MM-DD`（例如「今天是否已做过每日备份」）。 */
export function localDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * 可放进文件名的 UTC 时间戳，例如 `2026-12-17T02-30-00-123Z`。
 * 不含 `:`（Windows 文件名不允许），按字典序排序即按时间排序。
 */
export function fileSafeTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}
