import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { quickSearch, type QuickSearchItem } from '../api/views.ts';
import { errorMessage } from '../lib/errors.ts';
import { sharedDialogStack } from './dialog-stack.ts';

const ENTITY_LABELS: Record<QuickSearchItem['entityType'], string> = {
  PROJECT_SET: '项目集',
  PROJECT: '项目',
  REVIEW: '评审',
  CAPABILITY: '能力',
  ACHIEVEMENT: '成果',
};

/** 全局快速定位面板（Ctrl/Cmd + K）：实时检索当前权限范围内的项目集、项目、评审与资产。 */
export function CommandPalette({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (route: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<QuickSearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setError(null);
    setSelected(0);
    const dialogId = sharedDialogStack.push();
    dialogIdRef.current = dialogId;
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      window.clearTimeout(id);
      sharedDialogStack.pop(dialogId);
      if (dialogIdRef.current === dialogId) dialogIdRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(() => {
      void quickSearch({ q: query }, { signal: ctrl.signal })
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setItems(res.items);
          setSelected(0);
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          setError(errorMessage(err));
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoading(false);
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const dialogId = dialogIdRef.current;
      if (dialogId === null || !sharedDialogStack.isTop(dialogId)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelected((s) => (items.length > 0 ? (s + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelected((s) => (items.length > 0 ? (s - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[selected]) {
        e.preventDefault();
        onNavigate(items[selected].route);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, items, selected, onClose, onNavigate]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-slate-900/35 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="全局快速定位"
        className="w-[560px] max-w-[92vw] bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2.5">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索项目集、项目编号、评审、能力或成果..."
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 outline-none bg-transparent"
          />
          <kbd className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-500">
            ESC
          </kbd>
        </div>

        <div className="max-h-[340px] overflow-y-auto p-2">
          {error ? (
            <div className="py-8 text-center text-xs text-red-600">{error}</div>
          ) : loading && items.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">正在检索…</div>
          ) : items.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">无匹配结果</div>
          ) : (
            items.map((item, idx) => (
              <button
                key={`${item.entityType}:${item.id}`}
                type="button"
                onClick={() => {
                  onNavigate(item.route);
                  onClose();
                }}
                onMouseEnter={() => setSelected(idx)}
                className={`w-full px-3 py-2 rounded-lg flex items-center justify-between gap-3 text-left transition-colors ${
                  idx === selected ? 'bg-blue-50 text-blue-900' : 'hover:bg-slate-50 text-slate-800'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[11px] text-slate-400 shrink-0">
                    {ENTITY_LABELS[item.entityType]}
                  </span>
                  <span className="text-xs font-medium truncate">{item.title}</span>
                </div>
                <span className="text-[11px] font-mono text-slate-400 shrink-0">
                  {item.code || item.subtitle}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-100 bg-slate-50 text-[11px] text-slate-400 flex items-center gap-4">
          <span>↑↓ 选择</span>
          <span>↵ 跳转</span>
          <span>按当前权限范围检索</span>
        </div>
      </div>
    </div>
  );
}
