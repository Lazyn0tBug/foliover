// 本地日期键：用例层（每日维护是否已做）与 infrastructure 共用，纯函数，放在领域公共模块。

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 本地时区的日期键 `YYYY-MM-DD`（例如「今天是否已做过每日备份」）。 */
export function localDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}
