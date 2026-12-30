// 评审会表单与日程的显示：方式选项与状态颜色；时间换算用 src/lib/api.ts 的 toDateTimeInput、fromDateTimeInput。

export const MODE_OPTIONS = [
  { value: 'OFFLINE', label: '线下' },
  { value: 'ONLINE', label: '线上' },
] as const;

/** 日程与评审会状态的颜色 */
export const SESSION_TONES: Record<string, string> = {
  SCHEDULED: 'text-slate-600',
  IN_PROGRESS: 'text-sky-700',
  DONE: 'text-emerald-700',
  CANCELLED: 'text-slate-400 line-through',
};
