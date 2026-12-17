import { AlertTriangle } from 'lucide-react';
import type {
  HybridRubricSchemaDTO,
  OverallScoreDTO,
} from '../../../../packages/rubric-core/src/index.ts';
import { EXECUTION_OUTCOME_META } from '../../../lib/labels.ts';
import { failedPassTitles, finalScoreNote } from './execution-result.ts';

/** 出分后的结论条，以及未通过的通过项 */
export function ResultSummary({
  overall,
  rubric,
}: {
  overall: OverallScoreDTO;
  rubric: HybridRubricSchemaDTO | undefined;
}) {
  return (
    <>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4 bg-white border border-slate-200 rounded-lg p-5">
        <div>
          <div className="text-xs text-slate-500">结论</div>
          <div
            className={`text-xl font-bold mt-1 ${overall.outcome === 'PASSED' ? 'text-emerald-700' : 'text-red-700'}`}
          >
            {EXECUTION_OUTCOME_META[overall.outcome]?.label ?? overall.outcome}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">通过项</div>
          <div
            className={`text-lg font-bold mt-1.5 ${overall.failedPassItemIds.length === 0 ? 'text-emerald-700' : 'text-red-700'}`}
          >
            {overall.failedPassItemIds.length === 0
              ? '全部通过'
              : `${overall.failedPassItemIds.length} 项不通过`}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">主观得分 / 客观得分 / 加分</div>
          <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1.5">
            {overall.subjectiveScore} / {overall.objectiveScore} / {overall.bonusScore}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">最终得分 {finalScoreNote(overall)}</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {overall.finalScore ?? '—'}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">及格线</div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {overall.passScore ?? '—'}
          </div>
        </div>
      </div>

      {overall.failedPassItemIds.length > 0 && rubric && (
        <div className="p-4 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            未通过的通过项：{failedPassTitles(rubric, overall.failedPassItemIds).join('、')}
          </span>
        </div>
      )}
    </>
  );
}
