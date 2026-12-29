import { useState } from 'react';
import { FileSpreadsheet, Loader2, Lock } from 'lucide-react';
import { startReviewRubricExcelImport, startRubricCopilot } from '../../api/reviews.ts';
import { BaselineOptionGroups } from '../rubrics/baseline/BaselineOptionGroups.tsx';
import { BaselineWorkbench } from '../rubrics/baseline/BaselineWorkbench.tsx';
import { ExcelImportModal } from '../rubrics/baseline/ExcelImportModal.tsx';
import { useResumedExcelImport } from '../rubrics/baseline/useResumedExcelImport.ts';
import { isTemporaryBaseline, TEMPORARY_BADGE_CLASS } from '../rubrics/baseline/baseline.ts';
import { FeedbackNotice, Notice, type Feedback } from '../../components/Notice.tsx';
import { SaveAsRubricButton } from '../rubrics/baseline/SaveAsRubricButton.tsx';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import { panelAccess, REVIEW_RUBRIC_HINT } from './rubric-panel/rubric-panel.ts';
import { useReviewRubric } from './rubric-panel/useReviewRubric.ts';

/**
 * 评审里的评分模型（评审基线）。开评前业务管理员可以：改选一份基线（初始基线或已冻结的评审基线，
 * 内容复制进本评审的临时基线）、从 Excel 导入、修改、逐项检查后确认，可以多次确认。
 * 开评须已确认当前内容；开评后基线冻结、只读，可被其他评审选用，也可以存为新的评分模型。
 *
 * 基线的显示、编辑台与确认用共用组件 BaselineWorkbench（评分模型页也用它）；
 * 数据读写与修订号冲突的处理在 rubric-panel/useReviewRubric.ts。本组件只加评审特有的改选与导入。
 */
export function ReviewRubricPanel({
  reviewId,
  reviewTitle,
  kindCode,
  closed,
  onChanged,
}: {
  reviewId: string;
  /** 存为评分模型时的默认名称 */
  reviewTitle: string;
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
    unappliedBaselineId,
    load,
    handleImported,
    reselect: doReselect,
    saveFromWorkshop,
    confirmRubric,
  } = useReviewRubric(reviewId, kindCode, onChanged);
  const [pick, setPick] = useState('');
  const { confirm, confirmDialog } = useConfirm();
  const [importOpen, setImportOpen] = useState(false);
  const [saved, setSaved] = useState<Feedback | null>(null);
  // 上次的 Excel 导入（导入中离开页面也会在服务端做完）：接着显示进度，或补一次结果
  const resumedImport = useResumedExcelImport(reviewId, handleImported);

  if (!view) {
    return (
      <section className="card p-4 text-xs text-slate-400">
        {banner ? banner.text : '正在读取评分模型...'}
      </section>
    );
  }

  const { baseline, locked } = view;
  const { editable } = panelAccess(view, closed);

  const reselectBaseline = async (targetBaselineId: string) => {
    if (!targetBaselineId) return;
    if (
      baseline &&
      !(await confirm({
        title: '改选评分模型',
        message: '改选后，本评审临时基线的内容会被所选基线覆盖，已做的修改不保留。确认改选？',
        confirmLabel: '改选',
        danger: true,
      }))
    ) {
      return;
    }
    void doReselect(targetBaselineId, () => setPick(''));
  };

  // 评审特有的操作：从 Excel 导入、选用或改选一份基线
  const reviewActions = editable ? (
    <>
      <button
        type="button"
        disabled={resumedImport.stage !== null}
        onClick={() => setImportOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        <FileSpreadsheet className="w-3.5 h-3.5" />
        从 Excel 导入
      </button>
      <span className="inline-flex items-center gap-1.5">
        <select
          value={pick}
          onChange={(e) => setPick(e.target.value)}
          className="rounded-md border border-slate-300 px-2 py-1.5 text-xs max-w-80"
        >
          <option value="">{baseline ? '改选一份基线…' : '选用一份基线…'}</option>
          <BaselineOptionGroups options={options} kindCode={kindCode} />
        </select>
        <button
          type="button"
          disabled={busy || !pick}
          onClick={() => void reselectBaseline(pick)}
          className="px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {baseline ? '改选' : '选用'}
        </button>
      </span>
    </>
  ) : null;

  const hint = editable ? <p className="text-[11px] text-slate-500">{REVIEW_RUBRIC_HINT}</p> : null;
  const showUnappliedAction = editable && !!unappliedBaselineId && banner?.type === 'warn';

  return (
    <section className="card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-900">评分模型</h2>
          {baseline && isTemporaryBaseline(baseline) && (
            <span className={TEMPORARY_BADGE_CLASS}>临时</span>
          )}
        </div>
        {locked && (
          <span className="inline-flex items-center gap-2 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Lock className="w-3 h-3" />
              评审已开评，评分模型只读
            </span>
            {baseline?.frozen && (
              <SaveAsRubricButton
                baselineId={baseline.baselineId}
                reviewTitle={reviewTitle}
                onDone={(feedback) => setSaved(feedback)}
              />
            )}
          </span>
        )}
      </div>
      <FeedbackNotice feedback={saved} />

      {showUnappliedAction ? (
        <Notice
          tone="warning"
          action={
            <button
              type="button"
              disabled={busy}
              onClick={() => void reselectBaseline(unappliedBaselineId)}
              className="shrink-0 px-2.5 py-1 rounded border border-amber-300 bg-white text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
            >
              改选刚导入的评分模型
            </button>
          }
        >
          {banner.text}
        </Notice>
      ) : (
        <FeedbackNotice feedback={banner} />
      )}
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

      {baseline ? (
        <BaselineWorkbench
          baseline={baseline}
          editable={editable}
          busy={busy}
          save={saveFromWorkshop}
          confirm={confirmRubric}
          copilot={{
            targetId: reviewId,
            start: (body) => startRubricCopilot(reviewId, body),
          }}
          closeLabel="返回评审"
          saveHint="保存后回到评审页确认"
          readOnlyHint="只读：评审已开评或已关闭，评分模型不再修改。"
          onWorkshopClosed={() => {
            void load();
            onChanged();
          }}
          actions={reviewActions}
        >
          {hint}
        </BaselineWorkbench>
      ) : (
        <div className="space-y-3">
          <div className="text-xs text-slate-500">还没有选用评分模型。</div>
          {reviewActions && (
            <div className="flex flex-wrap items-center gap-2">{reviewActions}</div>
          )}
          {hint}
        </div>
      )}

      {importOpen && (
        <ExcelImportModal
          start={(form) => startReviewRubricExcelImport(reviewId, form)}
          description="导入完成后复制为本评审的临时基线，覆盖现在的内容；导入期间有人保存过本评审的评分模型时只新建评分模型，不替换。"
          submitLabel="导入并替换评审的评分模型"
          onClose={() => {
            setImportOpen(false);
            void load();
          }}
          onCompiled={(res) => {
            setImportOpen(false);
            void handleImported(res);
          }}
        />
      )}
      {confirmDialog}
    </section>
  );
}
