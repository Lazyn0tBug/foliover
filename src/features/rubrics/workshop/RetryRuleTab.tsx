import { Play } from 'lucide-react';
import type {
  HybridRubricSchemaDTO,
  HybridSimulationCaseResult,
} from '../../../../packages/rubric-core/src/index.ts';
import { EXECUTION_OUTCOME_META } from '../../../lib/labels.ts';

/** 「再评规则与确定性试算」页：再评规则、各次满分封顶，以及按当前草稿试算典型情形。 */
export function RetryRuleTab({
  schemaJson,
  onSchemaChange,
  isDraft,
  canSimulate,
  simLoading,
  simWarnings,
  simResults,
  onRunSimulation,
}: {
  schemaJson: HybridRubricSchemaDTO;
  onSchemaChange: (schema: HybridRubricSchemaDTO) => void;
  isDraft: boolean;
  canSimulate: boolean;
  simLoading: boolean;
  simWarnings: string[];
  simResults: HybridSimulationCaseResult[];
  onRunSimulation: () => void;
}) {
  const policy = schemaJson.defaultRetryPolicy;
  const setPolicy = (patch: Partial<HybridRubricSchemaDTO['defaultRetryPolicy']>) =>
    onSchemaChange({ ...schemaJson, defaultRetryPolicy: { ...policy, ...patch } });

  return (
    <div className="space-y-4">
      {/* 再评规则：只存在评分模型里，选用它的评审按此执行（v7.4） */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">再评规则与各次满分封顶</h3>
          <p className="text-[11px] text-slate-500 mt-1">
            再评规则是评分模型的一部分，选用这个版本的评审都按它执行；在评审里修改即产生新版本。
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
          <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isDraft}
              checked={policy.allowRetry}
              onChange={(e) => setPolicy({ allowRetry: e.target.checked })}
            />
            <span>未通过后允许发起再评</span>
          </label>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              最大尝试次数（留空则不限次数）
            </label>
            <input
              type="number"
              min={1}
              max={20}
              disabled={!isDraft || !policy.allowRetry}
              value={policy.maxAttempts ?? ''}
              onChange={(e) => {
                const val = e.target.value.trim();
                setPolicy({ maxAttempts: val === '' ? null : Number(val) });
              }}
              placeholder="不限制"
              className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              各次满分封顶（逗号分隔，如 100, 90, 85）
            </label>
            <input
              type="text"
              disabled={!isDraft}
              value={(policy.attemptScoreCaps ?? []).join(', ')}
              onChange={(e) => {
                const nums = e.target.value
                  .split(/[,，\s]+/)
                  .map((s) => Number(s.trim()))
                  .filter((n) => Number.isFinite(n) && n > 0);
                setPolicy({ attemptScoreCaps: nums });
              }}
              placeholder="例如 100, 90, 85"
              className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <span className="text-slate-500">
            基于当前编辑态 Schema
            试算几种典型情形（全部通过、通过项不通过、低分再评与最后一次评审）。
          </span>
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
      </div>

      {simWarnings.length > 0 && (
        <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800">
          校验提示：{simWarnings.join('；')}
        </div>
      )}

      {simResults.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 text-xs font-semibold text-slate-900">
            确定性沙箱试算报告
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="px-4 py-2.5">试算场景</th>
                  <th className="px-3 py-2.5">尝试深度</th>
                  <th className="px-3 py-2.5">通过项</th>
                  <th className="px-3 py-2.5">总分 / 最终得分</th>
                  <th className="px-4 py-2.5">结论</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {simResults.map((s, idx) => (
                  <tr key={idx}>
                    <td className="px-4 py-2.5 text-slate-900 font-medium">{s.label}</td>
                    <td className="px-3 py-2.5 font-mono tabular-nums">第 {s.depth} 次</td>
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
                        ? `${s.verdict.totalScore} -> ${s.verdict.finalScore}${s.verdict.capped ? '（按本轮上限截断）' : ''}`
                        : '不计总分'}
                    </td>
                    <td className="px-4 py-2.5 font-semibold">
                      <span
                        className={
                          s.verdict.outcome === 'PASSED'
                            ? 'text-emerald-700'
                            : s.verdict.outcome === 'FAILED_RETRYABLE'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }
                      >
                        {EXECUTION_OUTCOME_META[s.verdict.outcome]?.label ?? s.verdict.outcome}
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
