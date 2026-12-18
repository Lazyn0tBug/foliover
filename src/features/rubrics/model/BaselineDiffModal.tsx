import { useEffect, useState } from 'react';
import {
  describeItemRule,
  type HybridRubricDimensionDTO,
} from '../../../../packages/rubric-core/src/index.ts';
import { getRubricBaseline, type RubricBaselineDetail } from '../../../api/rubrics.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { summarizeVerdictRule } from '../workshop/rubric-draft.ts';
import { Modal } from '../../../components/Modal.tsx';
import { Notice } from '../../../components/Notice.tsx';

/** 任选两份基线（初始基线或评审基线）左右对照：判定规则摘要、维度与评估项。 */
export function BaselineDiffModal({
  options,
  onClose,
}: {
  options: Array<{ id: string; label: string }>;
  onClose: () => void;
}) {
  const [leftId, setLeftId] = useState(options[0]?.id ?? '');
  const [rightId, setRightId] = useState(options[1]?.id ?? options[0]?.id ?? '');
  const [details, setDetails] = useState<Record<string, RubricBaselineDetail>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    for (const id of [leftId, rightId]) {
      if (!id || details[id]) continue;
      getRubricBaseline(id)
        .then((r) => setDetails((prev) => ({ ...prev, [id]: r })))
        .catch((err) => setError(errorMessage(err, '读取评分模型基线失败')));
    }
  }, [leftId, rightId]);

  const left = details[leftId];
  const right = details[rightId];

  return (
    <Modal title="评分模型基线对比" size="4xl" onClose={onClose}>
      <div className="space-y-4">
        {error && <Notice>{error}</Notice>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {[[leftId, setLeftId] as const, [rightId, setRightId] as const].map(
            ([value, setter], idx) => (
              <select
                key={idx}
                value={value}
                onChange={(e) => setter(e.target.value)}
                className="rounded-md border border-slate-300 px-3 py-2 bg-white"
              >
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            ),
          )}
        </div>

        {left && right && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[left, right].map((s, idx) => (
              <div
                key={s.baselineId + idx}
                className="border border-slate-200 rounded-lg p-4 space-y-3 bg-slate-50/50"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    {s.name}（修订 {s.revision}）
                  </span>
                  <span className="font-mono text-slate-500">{s.code}</span>
                </div>
                <div className="text-slate-600 tabular-nums">
                  {summarizeVerdictRule(s.schemaJson)}
                </div>
                <div className="space-y-2">
                  {(s.schemaJson?.dimensions ?? []).map((d: HybridRubricDimensionDTO) => (
                    <div
                      key={d.dimensionId}
                      className="bg-white border border-slate-200 rounded p-2.5"
                    >
                      <div className="font-medium text-slate-900 flex justify-between">
                        <span>{d.title}</span>
                        {d.maxScore !== undefined && (
                          <span className="font-mono">{d.maxScore}分</span>
                        )}
                      </div>
                      <ul className="mt-1.5 space-y-1 text-slate-600">
                        {d.items.map((it) => (
                          <li key={it.itemId} className="flex justify-between gap-2">
                            <span className="truncate">
                              {it.title}
                              {it.bonus ? ' [加分]' : ''}
                            </span>
                            <span className="tabular-nums shrink-0">{describeItemRule(it)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
