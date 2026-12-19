import type { ReactNode } from 'react';

export type NoticeTone = 'error' | 'success' | 'info' | 'warning';

const TONES: Record<NoticeTone, string> = {
  error: 'border-red-200 bg-red-50 text-red-700',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  info: 'border-blue-200 bg-blue-50 text-blue-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
};

/**
 * 页面与弹窗里的提示条：出错（红）、成功（绿）、说明（蓝）、提醒（黄）。
 * 出错用 role="alert"，读屏软件会立即读出；其余用 role="status"。
 * action 放在右侧（如「重试」按钮）。
 */
export function Notice({
  tone = 'error',
  action,
  className,
  children,
}: {
  tone?: NoticeTone;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`p-3 rounded-lg border text-xs leading-relaxed ${TONES[tone]} ${
        action ? 'flex items-center justify-between gap-3' : ''
      } ${className ?? ''}`}
    >
      {action ? <div className="min-w-0">{children}</div> : children}
      {action}
    </div>
  );
}

/** 操作结果的提示：成功、失败、提醒或说明。页面里用 `useState<Feedback | null>` 保存最近一次。 */
export type Feedback = { type: 'ok' | 'err' | 'warn' | 'info'; text: string };

const FEEDBACK_TONE: Record<Feedback['type'], NoticeTone> = {
  ok: 'success',
  err: 'error',
  warn: 'warning',
  info: 'info',
};

/** 显示最近一次操作结果；没有时不显示。 */
export function FeedbackNotice({ feedback }: { feedback: Feedback | null }) {
  if (!feedback) return null;
  return <Notice tone={FEEDBACK_TONE[feedback.type]}>{feedback.text}</Notice>;
}
