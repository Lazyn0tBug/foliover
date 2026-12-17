import { CheckCircle2, UserX } from 'lucide-react';
import { formatDateTime } from '../../../lib/api.ts';
import { SUBMISSION_PROGRESS_LABELS } from '../../../lib/labels.ts';
import type { ExecutionProgress } from '../../../api/executions.ts';
import { submissionSummary, type ProgressExpert } from './execution-result.ts';

/** 打分中：专家提交进度（盲评，只看是否提交）与汇总出分 */
export function ScoringProgressPanel({
  progress,
  summaryComment,
  onSummaryCommentChange,
  completing,
  onComplete,
  onReplace,
}: {
  progress: ExecutionProgress;
  summaryComment: string;
  onSummaryCommentChange: (v: string) => void;
  completing: boolean;
  onComplete: () => void;
  onReplace: (expert: ProgressExpert) => void;
}) {
  const { activeCount, submittedCount, allSubmitted } = submissionSummary(progress.experts);
  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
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
          <table className="w-full text-left border-collapse">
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
            <tbody className="divide-y divide-slate-100 text-xs">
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

      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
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
