import { useRef, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Upload, UserX } from 'lucide-react';
import { formatDateTime } from '../../../lib/api.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { SUBMISSION_PROGRESS_LABELS } from '../../../lib/labels.ts';
import { DownloadButton } from '../../../components/DownloadButton.tsx';
import { FeedbackNotice, type Feedback } from '../../../components/Notice.tsx';
import * as executionsApi from '../../../api/executions.ts';
import type { ExecutionProgress } from '../../../api/executions.ts';
import { submissionSummary, type ProgressExpert } from './execution-result.ts';

/** 打分中：专家提交进度（盲评，只看是否提交）、线下统一打分表导出/上传与汇总出分 */
export function ScoringProgressPanel({
  execId,
  progress,
  summaryComment,
  onSummaryCommentChange,
  completing,
  onComplete,
  onReplace,
  onUploaded,
}: {
  execId: string;
  progress: ExecutionProgress;
  summaryComment: string;
  onSummaryCommentChange: (v: string) => void;
  completing: boolean;
  onComplete: () => void;
  onReplace: (expert: ProgressExpert) => void;
  onUploaded: () => Promise<void>;
}) {
  const { activeCount, submittedCount, allSubmitted } = submissionSummary(progress.experts);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState<Feedback | null>(null);

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setUploadFeedback(null);
    try {
      const form = new FormData();
      form.set('file', file);
      const res = await executionsApi.uploadScoreSheet(execId, form);
      const overText =
        res.overwrittenCount > 0 ? `（覆盖 ${res.overwrittenCount} 位已有评分）` : '';
      setUploadFeedback({
        type: 'ok',
        text: `线下打分表已上传并拆分为 ${res.uploadedCount} 位专家评分${overText}。`,
      });
      await onUploaded();
    } catch (err) {
      setUploadFeedback({ type: 'err', text: errorMessage(err, '上传线下打分表失败') });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <div className="card p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-slate-500" />
              线下统一打分表
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              导出本项目统一打分表（每位专家一列，客观项同表展示结果）；填好后上传，系统整表校验并拆分至各位专家。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DownloadButton
              path={executionsApi.scoreSheetTemplatePath(execId)}
              fallbackName="线下打分表.xlsx"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              导出线下打分表 (.xlsx)
            </DownloadButton>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(e) => void handleFileChange(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-blue-300 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? '正在校验上传...' : '上传线下打分表 (.xlsx)'}
            </button>
          </div>
        </div>
        <FeedbackNotice feedback={uploadFeedback} />
      </div>

      <div className="card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">专家打分进度监控（盲评隔离）</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              出分前只显示是否提交与提交时间，不显示任何打分或意见；专家出分前可自行重新提交
            </p>
          </div>
          <span
            className={`text-xs font-medium ${allSubmitted ? 'text-emerald-700' : 'text-slate-600'}`}
          >
            {allSubmitted ? '全部有效专家已提交' : `已提交 ${submittedCount} / ${activeCount}`}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">专家姓名</th>
                <th className="py-3 px-4">所属部门 / 行业</th>
                <th className="py-3 px-4">指派状态</th>
                <th className="py-3 px-4">填报进度</th>
                <th className="py-3 px-4">提交时间</th>
                <th className="py-3 px-4 text-right">纠错操作</th>
              </tr>
            </thead>
            <tbody>
              {progress.experts.map((exp) => {
                const pKey = exp.submitted ? 'SUBMITTED' : 'NOT_SUBMITTED';
                const pMeta = SUBMISSION_PROGRESS_LABELS[pKey] ?? {
                  label: pKey,
                  tone: 'text-slate-500',
                };
                return (
                  <tr
                    key={exp.assignmentId}
                    className={
                      exp.assignStatus === 'REPLACED' ? 'bg-slate-50/60 text-slate-400' : ''
                    }
                  >
                    <td className="py-3 px-4 font-medium text-slate-900">{exp.displayName}</td>
                    <td className="py-3 px-4 font-mono">
                      {exp.deptCode} · {exp.industryCode}
                    </td>
                    <td className="py-3 px-4">
                      {exp.assignStatus === 'REPLACED'
                        ? `已更换（${exp.replaceReason}）`
                        : '有效指派'}
                    </td>
                    <td className={`py-3 px-4 ${pMeta.tone}`}>{pMeta.label}</td>
                    <td className="py-3 px-4 font-mono tabular-nums">
                      {formatDateTime(exp.submittedAt)}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      {exp.assignStatus === 'ASSIGNED' && !exp.submitted && (
                        <button
                          type="button"
                          onClick={() => onReplace(exp)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        >
                          <UserX className="w-3 h-3" /> 更换专家
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">汇总出分</h3>
        <div>
          <label className="block text-xs text-slate-600 mb-1">综合评审结论备注（选填）</label>
          <textarea
            rows={2}
            value={summaryComment}
            onChange={(e) => onSummaryCommentChange(e.target.value)}
            placeholder="可填写会议或 PMO 补充说明..."
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="text-xs text-slate-500">
            主观得分取专家打分的平均，客观项抄录录入结果，加总后按本轮上限截断再与及格线比较；任一通过项不通过即不通过
          </span>
          <button
            type="button"
            disabled={!allSubmitted || completing}
            onClick={onComplete}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
          >
            <CheckCircle2 className="w-4 h-4" />
            {completing ? '正在计算汇总裁决...' : '确认汇总出分'}
          </button>
        </div>
      </div>
    </div>
  );
}
