import { Play } from 'lucide-react';
import type { HybridSimulationCaseResult } from '../../../../packages/rubric-core/src/index.ts';
import { Notice } from '../../../components/Notice.tsx';

/**
 * 「确定性试算」页：按当前草稿试算几种典型情形，看各项得分、总分与是否通过。
 * 能否再评、各次的分数上限属于评审规则，在评审模型里设置，这里按满分试算。
 */
export function SimulationTab({
  canSimulate,
  simLoading,
  simWarnings,
  simResults,
  onRunSimulation,
}: {
  canSimulate: boolean;
  simLoading: boolean;
  simWarnings: string[];
  simResults: HybridSimulationCaseResult[];
  onRunSimulation: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="card p-5 text-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">确定性试算</h3>
          <p className="text-[11px] text-slate-500 mt-1">
            按当前内容试算几种典型情形（全部通过、通过项不通过、总分不足）。能否再评与各次的分数上限按评审模型，这里按满分试算。
          </p>
        </div>
        <button
          type="button"
          disabled={simLoading || !canSimulate}
          onClick={onRunSimulation}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
        >
          <Play className="w-3.5 h-3.5" />
          {simLoading ? '试算中...' : '运行确定性沙箱试算'}
        </button>
      </div>

      {simWarnings.length > 0 && <Notice tone="warning">校验提示：{simWarnings.join('；')}</Notice>}

      {simResults.length > 0 && (
        <div className="card overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
            确定性沙箱试算报告
          </div>
          <div className="overflow-x-auto">
            <table className="table text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="px-4 py-2.5">试算场景</th>
                  <th className="px-3 py-2.5">通过项</th>
                  <th className="px-3 py-2.5">总分 / 最终得分</th>
                  <th className="px-4 py-2.5">结论</th>
                </tr>
              </thead>
              <tbody>
                {simResults.map((s, idx) => (
                  <tr key={idx}>
                    <td className="px-4 py-2.5 text-slate-900 font-medium">{s.label}</td>
                    <td className="px-3 py-2.5">
                      <span
                        className={
                          s.verdict.failedPassItemIds.length === 0
                            ? 'text-emerald-700'
                            : 'text-red-700 font-medium'
                        }
                      >
                        {s.verdict.failedPassItemIds.length === 0
                          ? '全部通过'
                          : `${s.verdict.failedPassItemIds.length} 项不通过`}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono tabular-nums">
                      {s.verdict.finalScore !== null
                        ? `${s.verdict.totalScore} -> ${s.verdict.finalScore}${s.verdict.capped ? '（按本次上限截断）' : ''}`
                        : '不计总分'}
                    </td>
                    <td className="px-4 py-2.5 font-semibold">
                      <span className={s.verdict.passed ? 'text-emerald-700' : 'text-red-700'}>
                        {s.verdict.passed ? '通过' : '未通过'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
