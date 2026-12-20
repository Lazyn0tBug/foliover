import { useState, type ReactNode } from 'react';
import { CheckCircle2, Pencil } from 'lucide-react';
import { formatDateTime } from '../../../lib/api.ts';
import {
  RubricWorkshop,
  type RubricSavePayload,
  type WorkshopRubric,
} from '../workshop/RubricWorkshop.tsx';
import type { CopilotTarget } from '../workshop/useRubricCopilot.ts';
import {
  baselineKindLabel,
  canConfirm,
  confirmationStatus,
  formulaErrorSummary,
  isTemporaryBaseline,
  TEMPORARY_BADGE_CLASS,
  type BaselineContent,
} from './baseline.ts';
import { ConfirmBaselineModal } from './ConfirmBaselineModal.tsx';

/**
 * 一份基线的共用界面（评审里的评分模型面板与评分模型页共用）：
 * 名称、修订号、基线种类与确认状态，公式错误，「查看与修改」打开编辑台，「逐项检查并确认」。
 *
 * 读写由所在页面提供：save 保存编辑台的内容（带修订号，返回保存后的基线），
 * confirm 提交确认（成功或冲突时关弹窗，其他错误抛出由弹窗显示）。
 * 改选、导入、删除等各页面自己的操作放在 actions 里，与上面两个按钮排在一行；说明文字放在 children。
 */
export function BaselineWorkbench({
  baseline,
  editable,
  nameEditable = false,
  busy = false,
  save,
  confirm,
  copilot,
  closeLabel,
  readOnlyHint,
  saveHint,
  onWorkshopClosed,
  actions,
  children,
}: {
  baseline: BaselineContent;
  /** 能不能修改与确认（权限、是否冻结、是否绑定在评审上由所在页面判断） */
  editable: boolean;
  /** 编辑台里能不能改名称（名称属于评分模型，只在评分模型页可改） */
  nameEditable?: boolean;
  busy?: boolean;
  save: (payload: RubricSavePayload) => Promise<WorkshopRubric>;
  confirm: (revision: number, close: () => void) => Promise<void>;
  /** 助手作用的对象；只在可修改时给 */
  copilot?: CopilotTarget;
  /** 编辑台返回按钮的文字，如「返回评审」 */
  closeLabel: string;
  /** 只读时编辑台里说明为什么不能改 */
  readOnlyHint?: string;
  /** 可修改时编辑台头部的提示，如「保存后回到评审页确认」 */
  saveHint?: string;
  /** 编辑台关闭后（所在页面重新载入） */
  onWorkshopClosed: () => void;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const kind = baselineKindLabel(baseline);
  const temporary = isTemporaryBaseline(baseline);
  const status = confirmationStatus(baseline);
  const errors = formulaErrorSummary(baseline);
  const { confirmation } = baseline;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="font-medium text-slate-900">{baseline.name}</span>
        <span className="font-mono text-slate-400 text-[11px]">
          {baseline.code} · 修订 {baseline.revision}
        </span>
        <span className={temporary ? TEMPORARY_BADGE_CLASS : kind.tone}>{kind.label}</span>
        <span className={`font-medium ${status.tone}`}>{status.label}</span>
        {confirmation.current && confirmation.confirmedAt && (
          <span className="text-slate-400 text-[11px]">
            确认于 {formatDateTime(confirmation.confirmedAt)}
          </span>
        )}
      </div>

      {errors && <div className="text-[11px] text-red-700">{errors}</div>}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setWorkshopOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
        >
          <Pencil className="w-3.5 h-3.5" />
          {editable ? '查看与修改' : '查看与试算'}
        </button>
        {editable && (
          <button
            type="button"
            disabled={busy || !canConfirm(baseline, editable)}
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {confirmation.current ? '已确认' : '逐项检查并确认'}
          </button>
        )}
        {actions}
      </div>
      {children}

      {workshopOpen && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-50 p-6">
          <RubricWorkshop
            initialRubric={baseline}
            editable={editable}
            nameEditable={editable && nameEditable}
            closeLabel={closeLabel}
            onClose={() => {
              setWorkshopOpen(false);
              onWorkshopClosed();
            }}
            onSave={editable ? save : undefined}
            copilot={editable ? copilot : undefined}
            readOnlyHint={readOnlyHint}
            headerSlot={
              editable && saveHint ? (
                <span className="text-[11px] text-slate-500">{saveHint}</span>
              ) : undefined
            }
          />
        </div>
      )}

      {confirmOpen && (
        <ConfirmBaselineModal
          rubric={baseline}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => confirm(baseline.revision, () => setConfirmOpen(false))}
        />
      )}
    </div>
  );
}
