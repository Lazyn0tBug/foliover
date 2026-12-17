import { useCallback, useState, type ReactNode } from 'react';
import { Modal } from './Modal.tsx';

export type ConfirmOptions = {
  title: string;
  message: ReactNode;
  /** 确认按钮文字，默认「确定」。 */
  confirmLabel?: string;
  /** 删除、作废这类不能撤回的操作用红色确认按钮。 */
  danger?: boolean;
};

export type ReasonOptions = ConfirmOptions & {
  /** 原因输入框的说明，如「废弃原因（记入审计）」；不填原因不能确认。 */
  reasonLabel: string;
};

type Pending =
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (ok: boolean) => void }
  | { kind: 'reason'; options: ReasonOptions; resolve: (reason: string | null) => void };

/**
 * 确认框（替代 window.confirm / window.prompt）：与其他弹窗同样式，可写标题与说明，
 * 危险操作用红色按钮；浏览器也不会因为连续弹窗而提示「阻止此页面再弹出对话框」。
 *
 * 用法：
 *   const { confirm, confirmWithReason, confirmDialog } = useConfirm();
 *   if (!(await confirm({ title: '删除模型', message: '删除后无法恢复。', danger: true }))) return;
 *   const reason = await confirmWithReason({ …, reasonLabel: '废弃原因' }); // 取消时为 null
 *   …
 *   return <>{…}{confirmDialog}</>;
 *
 * 关闭（Esc、右上角、取消）都算不确认。危险操作打开时焦点在「取消」上，误按回车不会执行。
 */
export function useConfirm(): {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  confirmWithReason: (options: ReasonOptions) => Promise<string | null>;
  confirmDialog: ReactNode;
} {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => setPending({ kind: 'confirm', options, resolve })),
    [],
  );
  const confirmWithReason = useCallback(
    (options: ReasonOptions) =>
      new Promise<string | null>((resolve) => setPending({ kind: 'reason', options, resolve })),
    [],
  );

  const settle = (reason: string | null) => {
    if (pending?.kind === 'confirm') pending.resolve(reason !== null);
    if (pending?.kind === 'reason') pending.resolve(reason);
    setPending(null);
  };

  const confirmDialog = pending ? (
    <ConfirmDialog
      options={pending.options}
      reasonLabel={pending.kind === 'reason' ? pending.options.reasonLabel : undefined}
      onSettle={settle}
    />
  ) : null;

  return { confirm, confirmWithReason, confirmDialog };
}

function ConfirmDialog({
  options,
  reasonLabel,
  onSettle,
}: {
  options: ConfirmOptions;
  reasonLabel?: string;
  /** 确认时给出原因（不要原因时为空串），取消时为 null。 */
  onSettle: (reason: string | null) => void;
}) {
  const [reason, setReason] = useState('');
  const needsReason = reasonLabel !== undefined;
  const ready = !needsReason || reason.trim() !== '';

  return (
    <Modal
      title={options.title}
      size="sm"
      onClose={() => onSettle(null)}
      footer={
        <>
          <button
            type="button"
            autoFocus={options.danger && !needsReason}
            onClick={() => onSettle(null)}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            autoFocus={!options.danger && !needsReason}
            disabled={!ready}
            onClick={() => onSettle(reason.trim())}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium text-white disabled:opacity-50 ${
              options.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {options.confirmLabel ?? '确定'}
          </button>
        </>
      }
    >
      <div className="text-slate-700 leading-relaxed">{options.message}</div>
      {needsReason && (
        <label className="block space-y-1">
          <span className="block text-slate-600">{reasonLabel}</span>
          <textarea
            autoFocus
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5"
          />
        </label>
      )}
    </Modal>
  );
}
