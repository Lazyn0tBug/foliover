import { useState } from 'react';
import { CheckCircle2, ClipboardCheck } from 'lucide-react';
import * as confirmationsApi from '../../../api/confirmations.ts';
import type { ExecutionResult } from '../../../api/executions.ts';
import { MaterialPickModal } from '../../../components/MaterialPickModal.tsx';
import { CONFIRMATION_BASIS_LABELS } from '../../../lib/labels.ts';
import { formatDateTime } from '../../../lib/api.ts';

/**
 * 评审确认：已确认的显示依据与时间（可以更正）；还没有确认的，组织评审的人可以确认。
 * 按签字材料确认的要选本项目的签字材料。
 */
export function ConfirmationPanel({
  execId,
  result,
  onChanged,
}: {
  execId: string;
  result: ExecutionResult;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const confirmation = result.confirmation;
  const options = result.confirmOptions;
  if (!confirmation && !options) return null;
  const signedBasis = options?.confirmBasis === 'SIGNED_MATERIAL';

  return (
    <div
      className={`card p-4 flex flex-wrap items-start justify-between gap-3 text-xs ${
        confirmation ? 'text-slate-700' : 'text-amber-800 bg-amber-50 border-amber-200'
      }`}
    >
      <div className="space-y-1">
        {confirmation ? (
          <>
            <div className="flex items-center gap-1.5 font-semibold text-emerald-700">
              <CheckCircle2 className="w-4 h-4" /> 已确认
              <span className="font-normal text-slate-500">
                · 依据{CONFIRMATION_BASIS_LABELS[confirmation.basis ?? ''] ?? '—'} ·{' '}
                {formatDateTime(confirmation.registeredAt)}
              </span>
            </div>
            {confirmation.materials.length > 0 && (
              <div>
                依据资料：
                {confirmation.materials.map((m) => `${m.title}（第 ${m.versionNo} 版）`).join('、')}
              </div>
            )}
            {confirmation.note && <div>说明：{confirmation.note}</div>}
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5 font-semibold">
              <ClipboardCheck className="w-4 h-4" /> 待确认
            </div>
            <div>
              {signedBasis
                ? '这个评审按签字材料确认：线下签字后，上传签字表并选它确认。'
                : '这个评审按评分结果确认。'}
              确认后项目人员才收到通知、看到这一次的结论与意见。
            </div>
          </>
        )}
      </div>
      {options && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={
            confirmation
              ? 'px-3 py-1.5 rounded border border-slate-300 bg-white font-medium hover:bg-slate-50'
              : 'px-3 py-1.5 rounded btn-primary font-medium'
          }
        >
          {confirmation ? '更正确认' : '确认结果'}
        </button>
      )}
      {open && options && (
        <MaterialPickModal
          title={confirmation ? '更正评审确认' : '确认这一次的评审结果'}
          description={
            confirmation
              ? '更正会替换原来的依据与说明，原来的登记保留为已更正。'
              : '确认这一次的结论。确认后项目人员收到通知；评审项有结论的，评审任务上本项目随之完成。'
          }
          materials={options.materials}
          needSigned={signedBasis}
          textLabel="说明"
          confirmText={confirmation ? '更正' : '确认'}
          onClose={() => setOpen(false)}
          onConfirm={async ({ materialIds, text }) => {
            await confirmationsApi.confirmReviewRound(execId, {
              materialIds,
              note: text || null,
              ...(confirmation ? { supersedesId: confirmation.id } : {}),
            });
            setOpen(false);
            await onChanged();
          }}
        />
      )}
    </div>
  );
}
