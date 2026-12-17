// 日期键与文件名时间戳：集中在一处，避免各处手写补零拼接。
// localDateKey 是纯函数，用例层也要用，定义在 packages/domain/src/common/local-date.ts，这里转出。

export { localDateKey } from '../../domain/src/common/local-date.ts';

/**
 * 可放进文件名的 UTC 时间戳，例如 `2026-12-17T02-30-00-123Z`。
 * 不含 `:`（Windows 文件名不允许），按字典序排序即按时间排序。
 */
export function fileSafeTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-');
}
