import type { ReactNode } from 'react';

export type StatusTone =
  | 'primary'
  | 'success'
  | 'warn'
  | 'unconfirmed'
  | 'danger'
  | 'neutral'
  | 'asset'
  | 'frozen';

const TONE_CLASSES: Record<StatusTone, string> = {
  primary: 'bg-blue-50 text-blue-700 border-blue-200',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warn: 'bg-amber-50 text-amber-800 border-amber-200',
  unconfirmed: 'bg-amber-50 text-amber-800 border-amber-400 border-dashed',
  danger: 'bg-red-50 text-red-700 border-red-200',
  neutral: 'bg-slate-100 text-slate-600 border-slate-200',
  asset: 'bg-teal-50 text-teal-700 border-teal-200',
  frozen: 'bg-slate-100 text-slate-700 border-slate-300',
};

/** 语义状态徽标：每行最多使用 1 个彩色状态徽标以保持高信噪比。 */
export function StatusBadge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
