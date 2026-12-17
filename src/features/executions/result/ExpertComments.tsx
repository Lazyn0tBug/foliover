import { formatDateTime } from '../../../lib/api.ts';
import type { ExecutionResult } from '../../../api/executions.ts';

/** 出分后各专家的总体评语 */
export function ExpertComments({ experts }: { experts: ExecutionResult['experts'] }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
      <div className="px-5 py-3.5">
        <h2 className="text-sm font-semibold text-slate-900">专家总体评语</h2>
      </div>
      {experts.map((e) => (
        <div key={e.userId} className="p-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">
              {e.displayName} ({e.deptCode} · {e.industryCode})
            </span>
            <span className="font-mono tabular-nums text-slate-500">
              提交于 {formatDateTime(e.submittedAt)}
            </span>
          </div>
          <p className="text-xs text-slate-700 leading-relaxed">
            {e.overallComment || '（无总体评语）'}
          </p>
        </div>
      ))}
    </div>
  );
}
