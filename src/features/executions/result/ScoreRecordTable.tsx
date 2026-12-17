import { Fragment } from 'react';
import {
  describeItemRule,
  type HybridRubricSchemaDTO,
  type ItemScoreDTO,
  type OverallScoreDTO,
} from '../../../../packages/rubric-core/src/index.ts';
import type { ExecutionResult } from '../../../api/executions.ts';
import {
  ITEM_SOURCE_LABELS,
  ITEM_TYPE_LABELS,
  formatObjectiveCounts,
} from '../../../lib/labels.ts';
import { expertCell, overallCell, sumScores } from './execution-result.ts';

/** 打分记录表：各专家评分是总体评分的子列；客观项专家列不显示分数 */
export function ScoreRecordTable({
  rubric,
  overall,
  experts,
}: {
  rubric: HybridRubricSchemaDTO;
  overall: OverallScoreDTO;
  experts: ExecutionResult['experts'];
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200">
        <h2 className="text-sm font-semibold text-slate-900">打分记录表</h2>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <th className="py-3 px-4">维度 / 评估项</th>
              <th className="py-3 px-4">来源 · 种类 · 规则</th>
              {experts.map((e) => (
                <th key={e.userId} className="py-3 px-4 text-right">
                  {e.displayName}
                </th>
              ))}
              <th className="py-3 px-4 text-right">总体</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rubric.dimensions.map((dim) => (
              <Fragment key={dim.dimensionId}>
                <tr className="bg-slate-50/70 font-semibold text-slate-900">
                  <td className="py-2.5 px-4" colSpan={3 + experts.length}>
                    {dim.title}
                    {dim.maxScore ? (
                      <span className="ml-2 font-normal text-slate-500">满分 {dim.maxScore}</span>
                    ) : null}
                  </td>
                </tr>
                {dim.items.map((item) => {
                  const ov = overall.items.find((x) => x.itemId === item.itemId);
                  const itemType = ov?.itemType ?? 'TEXT';
                  const isObjective = item.scoring.method === 'OBJECTIVE';
                  const failed = overall.failedPassItemIds.includes(item.itemId);
                  return (
                    <tr key={item.itemId} className="hover:bg-slate-50/50 align-top">
                      <td className="py-2.5 px-4 pl-8 text-slate-800">
                        <div>{item.title}</div>
                        {item.bonus && (
                          <span className="text-[11px] font-medium text-violet-700">加分项</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600">
                        <div>
                          {ITEM_SOURCE_LABELS[ov?.source ?? 'SUBJECTIVE']} ·{' '}
                          {ITEM_TYPE_LABELS[itemType] ?? itemType}
                        </div>
                        <div className="text-[11px] text-slate-400">{describeItemRule(item)}</div>
                      </td>
                      {experts.map((e) => {
                        const entry: ItemScoreDTO | undefined = (e.score?.items ?? []).find(
                          (r: ItemScoreDTO) => r.itemId === item.itemId,
                        );
                        return (
                          <td
                            key={e.userId}
                            className="py-2.5 px-4 text-right font-mono tabular-nums"
                          >
                            {isObjective ? (
                              <span className="text-slate-300">—</span>
                            ) : (
                              <div
                                className={
                                  itemType === 'PASS_FAIL'
                                    ? entry?.passed
                                      ? 'text-emerald-700'
                                      : 'text-red-700'
                                    : ''
                                }
                              >
                                {expertCell(itemType, entry)}
                              </div>
                            )}
                            {entry?.comment && (
                              <div className="text-[11px] text-slate-600 font-sans text-left mt-0.5 max-w-[200px] ml-auto">
                                {entry.comment}
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        <div
                          className={
                            ov?.notApplicable
                              ? 'text-slate-500 font-semibold'
                              : itemType === 'PASS_FAIL'
                                ? failed
                                  ? 'text-red-700 font-semibold'
                                  : 'text-emerald-700 font-semibold'
                                : 'text-blue-700 font-semibold'
                          }
                        >
                          {overallCell(ov)}
                        </div>
                        {ov?.counts && (
                          <div className="text-[11px] text-slate-500 font-sans">
                            {formatObjectiveCounts(
                              ov.counts,
                              item.scoring.method === 'OBJECTIVE' ? item.scoring.unit : undefined,
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
            <tr className="bg-slate-100/80 font-bold text-slate-900">
              <td className="py-3 px-4">合计</td>
              <td className="py-3 px-4 text-slate-500 font-normal">
                专家列为个人主观打分（含加分项）
              </td>
              {experts.map((e) => (
                <td key={e.userId} className="py-3 px-4 text-right font-mono tabular-nums">
                  {sumScores(e.score?.items)}
                </td>
              ))}
              <td className="py-3 px-4 text-right font-mono tabular-nums text-blue-700">
                {overall.totalScore ?? '—'}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
