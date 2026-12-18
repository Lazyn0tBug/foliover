import { useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Loader2, Lock, Pencil } from 'lucide-react';
import { formatDateTime } from '../../lib/api.ts';
import { rubricBaselineLabel } from '../../lib/rubric-options.ts';
import { CompileExcelModal } from '../rubrics/CompileExcelModal.tsx';
import { RubricWorkshop } from '../rubrics/workshop/RubricWorkshop.tsx';
import { FeedbackNotice } from '../../components/Notice.tsx';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import {
  baselineStateLabel,
  importedMessage,
  panelAccess,
  rubricStatus,
} from './rubric-panel/rubric-panel.ts';
import { useReviewRubric } from './rubric-panel/useReviewRubric.ts';
import { useResumedExcelImport } from './rubric-panel/useResumedExcelImport.ts';
import { ConfirmRubricModal } from './rubric-panel/ConfirmRubricModal.tsx';

/**
 * 评审里的评分模型（评审基线）。开评前业务管理员可以：改选一份基线（初始基线或已冻结的评审基线，
 * 内容复制进本评审的临时基线）、从 Excel 导入、修改、逐项检查后确认，可以多次确认。
 * 开评须已确认当前内容；开评后基线冻结、只读，可被其他评审选用。
 *
 * 数据读写与修订号冲突的处理在 rubric-panel/useReviewRubric.ts，
 * 判断与提示文字在 rubric-panel/rubric-panel.ts；本组件只管界面状态与组装。
 */
export function ReviewRubricPanel({
  reviewId,
  kindCode,
  closed,
  onChanged,
}: {
  reviewId: string;
  /** 评审种类：可选用的基线里同种类的评审基线排在前面 */
  kindCode: string;
  closed: boolean;
  /** 评分模型变化后刷新评审详情 */
  onChanged: () => void;
}) {
  const {
    view,
    options,
    busy,
    banner,
    load,
    afterChange,
    reselect: doReselect,
    saveFromWorkshop,
    confirmRubric,
  } = useReviewRubric(reviewId, kindCode, onChanged);
  const [pick, setPick] = useState('');
  const { confirm, confirmDialog } = useConfirm();
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // 上次的 Excel 导入（导入中离开页面也会在服务端做完）：接着显示进度，或补一次结果
  const resumedImport = useResumedExcelImport(reviewId, (res) => afterChange(importedMessage(res)));

  if (!view) {
    return (
      <section className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-400">
        {banner ? banner.text : '正在读取评分模型...'}
      </section>
    );
  }

  const { baseline: rubric, locked } = view;
  const confirmation = rubric?.confirmation;
  const { editable } = panelAccess(view, closed);
  const status = rubricStatus(rubric);

  const reselect = async () => {
    if (!pick) return;
    if (
      rubric &&
      !(await confirm({
        title: '改选评分模型',
        message: '改选后，本评审临时基线的内容会被所选基线覆盖，已做的修改不保留。确认改选？',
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
            <span className="font-medium text-slate-900">{rubric.name}</span>
            <span className="font-mono text-slate-500">
              {rubric.code} · 修订 {rubric.revision}
            </span>
            <span className={rubric.frozen ? 'text-emerald-700' : 'text-amber-700'}>
              {baselineStateLabel(rubric)}
            </span>
            <span className={`font-medium ${status.tone}`}>{status.label}</span>
            {confirmation?.current && confirmation.confirmedAt && (
              <span className="text-slate-500">
                确认于 {formatDateTime(confirmation.confirmedAt)}
              </span>
            )}
          </>
        ) : (
          <span className="text-slate-500">还没有选用评分模型。</span>
        )}
      </div>

      {rubric && rubric.formulaErrors.length > 0 && (
        <div className="text-[11px] text-red-700">
          有 {rubric.formulaErrors.length} 个公式有错误，改正后才能确认：
          {rubric.formulaErrors.map((f) => `「${f.title}」${f.message}`).join('；')}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {rubric && (
          <button
            type="button"
            onClick={() => setWorkshopOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            <Pencil className="w-3.5 h-3.5" />
            {editable ? '查看与修改' : '查看'}
          </button>
        )}
        {editable && rubric && (
          <button
            type="button"
            disabled={busy || rubric.formulaErrors.length > 0 || confirmation?.current}
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {confirmation?.current ? '已确认' : '逐项检查并确认'}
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
              <option value="">改选一份基线…</option>
              {options.map((o) => (
                <option key={o.baselineId} value={o.baselineId}>
                  {rubricBaselineLabel(o)}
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
          本评审的评分模型是一份临时基线：改选或导入会用所选内容覆盖它，修改都在它上面进行。
          再评规则在编辑台「再评规则与确定性试算」里修改。修改、导入或改选后须重新确认，可以多次确认；
          开评须已确认当前内容，开评后基线冻结，可被其他评审选用。多人同时修改时，后保存的会被拒绝并提示重新载入。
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
            void afterChange(importedMessage(res));
          }}
        />
      )}

      {confirmOpen && rubric && (
        <ConfirmRubricModal
          rubric={rubric}
          onClose={() => setConfirmOpen(false)}
          onConfirm={() => confirmRubric(rubric.revision, () => setConfirmOpen(false))}
        />
      )}
      {confirmDialog}
    </section>
  );
}
