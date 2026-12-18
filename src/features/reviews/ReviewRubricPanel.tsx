import { useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Loader2, Lock, Pencil, RefreshCw } from 'lucide-react';
import { formatDateTime } from '../../lib/api.ts';
import { rubricVersionLabel } from '../../lib/rubric-options.ts';
import { CompileExcelModal } from '../rubrics/CompileExcelModal.tsx';
import { RubricWorkshop } from '../rubrics/workshop/RubricWorkshop.tsx';
import { FeedbackNotice } from '../../components/Notice.tsx';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import {
  heldByOtherText,
  importedMessage,
  panelAccess,
  rubricStatus,
  versionStateLabel,
} from './rubric-panel/rubric-panel.ts';
import { useReviewRubric } from './rubric-panel/useReviewRubric.ts';
import { useResumedExcelImport } from './rubric-panel/useResumedExcelImport.ts';
import { ConfirmRubricModal } from './rubric-panel/ConfirmRubricModal.tsx';

/**
 * 评审里的评分模型。开评前业务管理员可以：改选一个完成的版本、从 Excel 导入、
 * 修改（第一次修改生成同一模型的新版本）、逐项检查后确认。开评须已确认；开评后只读。
 *
 * 修改锁的取得、释放与失效处理在 rubric-panel/useReviewRubric.ts，
 * 判断与提示文字在 rubric-panel/rubric-panel.ts；本组件只管界面状态与组装。
 */
export function ReviewRubricPanel({
  reviewId,
  planning,
  closed,
  onChanged,
}: {
  reviewId: string;
  /** 评审筹备中（未开评）：打开即取修改锁 */
  planning: boolean;
  closed: boolean;
  /** 评分模型变化后刷新评审详情 */
  onChanged: () => void;
}) {
  const wantLock = planning && !closed;
  const {
    view,
    options,
    busy,
    banner,
    load,
    afterChange,
    reselect: doReselect,
    markWorkshopBase,
    saveFromWorkshop,
    confirmRubric,
  } = useReviewRubric(reviewId, wantLock, onChanged);
  const [pick, setPick] = useState('');
  const { confirm, confirmDialog } = useConfirm();
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // 上次的 Excel 导入（导入中离开页面也会在服务端做完）：接着显示进度，或补一次结果
  const resumedImport = useResumedExcelImport(reviewId, (res) =>
    afterChange(importedMessage(res.rubric?.name, res.formulaErrors?.length ?? 0)),
  );

  if (!view) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-400">
        {banner ? banner.text : '正在读取评分模型...'}
      </section>
    );
  }

  const { rubric, locked, confirmation, editLock } = view;
  const { editable, heldByOther } = panelAccess(view, closed);
  const status = rubricStatus(rubric, confirmation);

  const reselect = async () => {
    if (!pick) return;
    if (
      view.owned &&
      !(await confirm({
        title: '改选评分模型',
        message: '改选后，本评审修改中的版本如果没有别处在用会被删除。确认改选？',
        confirmLabel: '改选',
        danger: true,
      }))
    ) {
      return;
    }
    void doReselect(pick, () => setPick(''));
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900">评分模型</h2>
        {locked && (
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
            <Lock className="w-3 h-3" />
            评审已开评，评分模型只读
          </span>
        )}
      </div>

      {heldByOther && (
        <div className="flex flex-wrap items-center gap-2 p-2.5 rounded border border-amber-200 bg-amber-50 text-xs text-amber-800">
          <Lock className="w-3.5 h-3.5" />
          <span>
            {heldByOtherText(
              editLock,
              editLock.expiresAt ? formatDateTime(editLock.expiresAt) : null,
            )}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 bg-white text-[11px] hover:bg-amber-100"
          >
            <RefreshCw className="w-3 h-3" />
            重新载入
          </button>
        </div>
      )}

      <FeedbackNotice feedback={banner} />
      <FeedbackNotice feedback={resumedImport.notice} />
      {resumedImport.stage && (
        <div
          role="status"
          className="flex items-center gap-2 p-2.5 rounded border border-blue-200 bg-blue-50 text-xs text-blue-800"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          上次的 Excel 导入仍在进行：{resumedImport.stage}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {rubric ? (
          <>
            <span className="font-medium text-slate-900">
              {rubric.name} v{rubric.version}
            </span>
            <span className="font-mono text-slate-500">{rubric.code}</span>
            <span className={rubric.completedAt ? 'text-emerald-700' : 'text-amber-700'}>
              {versionStateLabel(rubric, view.owned)}
            </span>
            <span className={`font-medium ${status.tone}`}>{status.label}</span>
            {confirmation.current && confirmation.confirmedAt && (
              <span className="text-slate-500">
                确认于 {formatDateTime(confirmation.confirmedAt)}
              </span>
            )}
          </>
        ) : (
          <span className="text-slate-500">还没有选用评分模型。</span>
        )}
      </div>

      {view.formulaErrors.length > 0 && (
        <div className="text-[11px] text-red-700">
          有 {view.formulaErrors.length} 个公式有错误，改正后才能确认：
          {view.formulaErrors.map((f) => `「${f.title}」${f.message}`).join('；')}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {rubric && (
          <button
            type="button"
            onClick={() => {
              markWorkshopBase(rubric);
              setWorkshopOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            <Pencil className="w-3.5 h-3.5" />
            {editable ? '查看与修改' : '查看'}
          </button>
        )}
        {editable && rubric && (
          <button
            type="button"
            disabled={busy || view.formulaErrors.length > 0 || confirmation.current}
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {confirmation.current ? '已确认' : '逐项检查并确认'}
          </button>
        )}
        {editable && (
          <button
            type="button"
            disabled={resumedImport.stage !== null}
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            从 Excel 导入
          </button>
        )}
        {editable && (
          <span className="inline-flex items-center gap-1.5">
            <select
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className="rounded-md border border-slate-300 px-2 py-1.5 text-xs max-w-72"
            >
              <option value="">改选一个完成的版本…</option>
              {options
                .filter((o) => o.id !== rubric?.id)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {rubricVersionLabel(o)}
                  </option>
                ))}
            </select>
            <button
              type="button"
              disabled={busy || !pick}
              onClick={reselect}
              className="px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              改选
            </button>
          </span>
        )}
      </div>
      {editable && (
        <p className="text-[11px] text-slate-500">
          第一次修改会把所选版本复制为同一模型的新版本，归本评审修改；之后的修改都在这个版本上。
          再评规则在编辑台「再评规则与确定性试算」里修改。修改、导入或改选后须重新确认；
          开评须已确认，开评后这个版本即为完成，可被其他评审选用。你离开本页即释放修改锁， 30
          分钟没有修改也会自动释放。
        </p>
      )}

      {workshopOpen && rubric && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-slate-50 p-6">
          <RubricWorkshop
            initialRubric={rubric}
            editable={editable}
            closeLabel="返回评审"
            onClose={() => {
              setWorkshopOpen(false);
              void load();
              onChanged();
            }}
            onSave={editable ? saveFromWorkshop : undefined}
            copilotReviewId={editable ? reviewId : undefined}
            headerSlot={
              editable ? (
                <span className="text-[11px] text-slate-500">保存后回到评审页确认</span>
              ) : heldByOther ? (
                <span className="text-[11px] text-amber-700">
                  {editLock.holder?.name} 正在修改，只能查看
                </span>
              ) : undefined
            }
          />
        </div>
      )}

      {importOpen && (
        <CompileExcelModal
          reviewId={reviewId}
          onClose={() => {
            setImportOpen(false);
            void load();
          }}
          onCompiled={(res) => {
            setImportOpen(false);
            void afterChange(importedMessage(res.rubric?.name, res.formulaErrors?.length ?? 0));
          }}
        />
      )}

      {confirmOpen && rubric && (
        <ConfirmRubricModal
          rubric={rubric}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => confirmRubric(() => setConfirmOpen(false))}
        />
      )}
      {confirmDialog}
    </section>
  );
}
