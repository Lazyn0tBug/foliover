import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { nextFocusIndex, sharedDialogStack } from './dialog-stack.ts';

const WIDTHS = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl',
} as const;

export type ModalSize = keyof typeof WIDTHS;

const stack = sharedDialogStack;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * 共用弹窗外壳：遮罩、白色面板、标题栏（标题与关闭按钮）、可滚动的内容区，可选底部按钮栏。
 *
 * - 按 Esc 或点右上角关闭调用 onClose；叠着几个弹窗时 Esc 只关最上面一个。
 *   正在提交时传 closeDisabled，Esc 与关闭按钮都不起作用。
 * - 点遮罩不关闭：表单填到一半误点外面不该丢掉内容。
 * - 打开时焦点移进弹窗，Tab 在弹窗内循环，关闭后焦点回到打开前的元素；
 *   内容里有 autoFocus 的输入框时焦点落在它上面。
 * - 标题用 aria-labelledby 关联，读屏软件会读出弹窗名称。
 */
export function Modal({
  title,
  icon,
  onClose,
  size = 'lg',
  closeDisabled = false,
  footer,
  children,
}: {
  title: ReactNode;
  icon?: ReactNode;
  onClose: () => void;
  size?: ModalSize;
  closeDisabled?: boolean;
  /** 底部按钮栏（右对齐）；表单的提交按钮可以放在内容里，不必放这里。 */
  footer?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ onClose, closeDisabled });

  useEffect(() => {
    latest.current = { onClose, closeDisabled };
  }, [onClose, closeDisabled]);

  useEffect(() => {
    const id = stack.push();
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (!stack.isTop(id) || !panel) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!latest.current.closeDisabled) latest.current.onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      const target = nextFocusIndex(
        items.length,
        items.indexOf(document.activeElement as HTMLElement),
        event.shiftKey,
      );
      if (target !== null) {
        event.preventDefault();
        items[target].focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      stack.pop(id);
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`bg-white border border-slate-200 rounded-xl shadow-xl w-full ${WIDTHS[size]} max-h-[90vh] flex flex-col overflow-hidden outline-none`}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <h2
            id={titleId}
            className="text-sm font-semibold text-slate-900 flex items-center gap-2 min-w-0"
          >
            {icon}
            <span className="truncate">{title}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="关闭"
            className="text-slate-400 hover:text-slate-700 disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto space-y-4 text-xs">{children}</div>
        {footer && (
          <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
