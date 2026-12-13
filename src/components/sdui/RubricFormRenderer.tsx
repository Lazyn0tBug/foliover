import { useMemo, useState } from 'react';
import { AlertCircle, BookOpen, Check, X } from 'lucide-react';
import {
  calculateHybridSubmissionTotal,
  compareThresholdValue,
  parseSopAnchors,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type SubmissionItemResponseDTO,
  type SubmissionResponsesDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { AGGREGATION_RULE_LABELS } from '../../lib/labels.ts';

interface RubricFormRendererProps {
  rubric: HybridRubricSchemaDTO;
  sopMarkdown: string;
  responses: SubmissionResponsesDTO;
  overallComment: string;
  readOnly?: boolean;
  previewMode?: boolean;
  onChangeResponses: (next: SubmissionResponsesDTO) => void;
  onChangeOverallComment: (next: string) => void;
}

function defaultResponseForItem(item: HybridRubricItemDTO): SubmissionItemResponseDTO {
  if (item.itemType === 'SCORE') {
    return { itemId: item.itemId, scoreValue: item.maxScore ?? 0, comment: '' };
  }
  if (item.itemType === 'PASS_FAIL') {
    return { itemId: item.itemId, passedValue: true, comment: '' };
  }
  if (item.itemType === 'THRESHOLD') {
    const t = item.targetValue ?? 0;
    const op = item.operator ?? '>=';
    return {
      itemId: item.itemId,
      metricValue: op === '<' || op === '<=' ? t : t,
      comment: '',
    };
  }
  return { itemId: item.itemId, comment: '' };
}

export function RubricFormRenderer({
  rubric,
  sopMarkdown,
  responses,
  overallComment,
  readOnly = false,
  previewMode = false,
  onChangeResponses,
  onChangeOverallComment,
}: RubricFormRendererProps) {
  const [openSopItemId, setOpenSopItemId] = useState<string | null>(null);
  const sopMap = useMemo(() => parseSopAnchors(sopMarkdown), [sopMarkdown]);

  const responseLookup = useMemo(() => {
    const map = new Map<string, SubmissionItemResponseDTO>();
    for (const r of responses.items) {
      map.set(r.itemId, r);
    }
    return map;
  }, [responses]);

  const normalizedResponses: SubmissionResponsesDTO = useMemo(() => {
    const items: SubmissionItemResponseDTO[] = [];
    for (const dim of rubric.dimensions) {
      for (const it of dim.items) {
        items.push(responseLookup.get(it.itemId) ?? defaultResponseForItem(it));
      }
    }
    return { items };
  }, [rubric, responseLookup]);

  const totalCalc = useMemo(
    () => calculateHybridSubmissionTotal(rubric, normalizedResponses),
    [rubric, normalizedResponses],
  );

  const gateStats = useMemo(() => {
    let gateCount = 0;
    let failedGates = 0;
    for (const dim of rubric.dimensions) {
      for (const it of dim.items) {
        const isGate = Boolean(
          it.isGate ||
          it.isVeto ||
          (rubric.verdictRule.evaluationMode === 'GATE_ONLY' &&
            (it.itemType === 'PASS_FAIL' || it.itemType === 'THRESHOLD')),
        );
        if (!isGate) continue;
        gateCount += 1;
        const entry = responseLookup.get(it.itemId) ?? defaultResponseForItem(it);
        if (it.itemType === 'PASS_FAIL' && !entry.passedValue) failedGates += 1;
        if (it.itemType === 'THRESHOLD') {
          const val = entry.metricValue ?? 0;
          if (!compareThresholdValue(val, it.operator ?? '>=', it.targetValue ?? 0))
            failedGates += 1;
        }
      }
    }
    return { gateCount, failedGates };
  }, [rubric, responseLookup]);

  const updateItem = (item: HybridRubricItemDTO, patch: Partial<SubmissionItemResponseDTO>) => {
    const nextMap = new Map<string, SubmissionItemResponseDTO>();
    for (const dim of rubric.dimensions) {
      for (const it of dim.items) {
        const cur = responseLookup.get(it.itemId) ?? defaultResponseForItem(it);
        nextMap.set(
          it.itemId,
          it.itemId === item.itemId ? { ...cur, ...patch, itemId: it.itemId } : cur,
        );
      }
    }
    onChangeResponses({ items: Array.from(nextMap.values()) });
  };

  const scoreItemCount = rubric.dimensions.reduce(
    (acc, d) => acc + d.items.filter((it) => it.itemType === 'SCORE').length,
    0,
  );
  const targetMax = rubric.verdictRule.normalizeToTarget
    ? (rubric.verdictRule.totalTargetScore ?? 100)
    : rubric.dimensions.reduce(
        (acc, d) =>
          acc +
          d.items
            .filter((it) => it.itemType === 'SCORE')
            .reduce((s, it) => s + (it.maxScore ?? 0), 0),
        0,
      );

  return (
    <div className="space-y-5">
      {/* Live Evaluation Summary Bar */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="text-sm font-semibold text-slate-900">
            {previewMode ? '实时评分表预览（专家填报视图）' : '专家独立评价与打分表'}
          </div>
          <div className="text-xs text-slate-500">
            {rubric.verdictRule.evaluationMode === 'GATE_ONLY'
              ? '纯红线门禁准出制 · 不计数值总分'
              : `打分步长 ${rubric.scoreStep} 分 · ${
                  rubric.verdictRule.normalizeToTarget
                    ? `折算目标分 ${rubric.verdictRule.totalTargetScore ?? 100} 分`
                    : `原始总分 ${targetMax} 分`
                }${rubric.verdictRule.passScore !== undefined ? ` · 合格线 ${rubric.verdictRule.passScore} 分` : ''}`}
          </div>
        </div>

        <div className="flex items-center gap-6">
          {gateStats.gateCount > 0 && (
            <div className="text-right">
              <div className="text-[11px] text-slate-500">红线 / 门禁自检</div>
              <div
                className={`text-sm font-semibold tabular-nums mt-0.5 ${
                  gateStats.failedGates > 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {gateStats.failedGates > 0
                  ? `${gateStats.failedGates} / ${gateStats.gateCount} 项未达标`
                  : `全部 ${gateStats.gateCount} 项达标`}
              </div>
            </div>
          )}

          {scoreItemCount > 0 && rubric.verdictRule.evaluationMode !== 'GATE_ONLY' && (
            <div className="flex items-baseline gap-1.5">
              <span className="text-xs text-slate-500">个人总分</span>
              <span className="text-2xl font-bold font-mono tabular-nums text-blue-700">
                {(totalCalc.normalizedScore ?? 0).toFixed(1)}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-400">/ {targetMax}</span>
            </div>
          )}
        </div>
      </div>

      {/* Dimensions & Heterogeneous Items */}
      {rubric.dimensions.map((dim) => {
        const dimScoreItems = dim.items.filter((it) => it.itemType === 'SCORE');
        const dimMax = dimScoreItems.reduce((acc, it) => acc + (it.maxScore ?? 0), 0);
        const dimSum = dimScoreItems.reduce(
          (acc, it) => acc + (responseLookup.get(it.itemId)?.scoreValue ?? it.maxScore ?? 0),
          0,
        );

        return (
          <section
            key={dim.dimensionId}
            className="bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-3 bg-slate-50 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">{dim.title}</h3>
              {dimMax > 0 && (
                <div className="text-xs font-mono tabular-nums text-slate-600">
                  数值小计 <span className="font-semibold text-slate-900">{dimSum.toFixed(1)}</span>{' '}
                  / {dimMax}
                </div>
              )}
            </div>

            <div className="divide-y divide-slate-100">
              {dim.items.map((item) => {
                const entry = responseLookup.get(item.itemId) ?? defaultResponseForItem(item);
                const sopText = sopMap[item.sopAnchor] || sopMap[item.itemId];
                const isSopOpen = openSopItemId === item.itemId;

                let needsComment = false;
                let commentMissing = false;
                let thresholdOk = true;

                if (item.itemType === 'SCORE') {
                  const maxS = item.maxScore ?? 0;
                  const val = entry.scoreValue ?? maxS;
                  const ratio = item.requireCommentBelowRatio ?? 0.8;
                  needsComment = maxS > 0 && val + 1e-6 < maxS * ratio;
                  commentMissing = needsComment && entry.comment.trim().length === 0;
                } else if (item.itemType === 'PASS_FAIL') {
                  const failed = entry.passedValue === false;
                  needsComment = failed && item.requireCommentWhenFailed !== false;
                  commentMissing = needsComment && entry.comment.trim().length === 0;
                } else if (item.itemType === 'THRESHOLD') {
                  const val = entry.metricValue ?? 0;
                  thresholdOk = compareThresholdValue(
                    val,
                    item.operator ?? '>=',
                    item.targetValue ?? 0,
                  );
                  needsComment = !thresholdOk && item.requireCommentWhenFailed !== false;
                  commentMissing = needsComment && entry.comment.trim().length === 0;
                } else if (item.itemType === 'TEXT') {
                  needsComment = Boolean(item.required);
                  commentMissing = needsComment && entry.comment.trim().length === 0;
                }

                return (
                  <div key={item.itemId} className="p-5 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-slate-900">{item.title}</span>
                          {item.isVeto && (
                            <span className="text-xs font-semibold text-red-700">
                              · 一票否决红线
                            </span>
                          )}
                          {!item.isVeto && item.isGate && (
                            <span className="text-xs font-semibold text-amber-700">
                              · 准出硬门禁
                            </span>
                          )}
                          {item.categoryTag && (
                            <span className="text-xs font-mono text-slate-400">
                              · {item.categoryTag}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          {item.itemType === 'SCORE' && (
                            <>
                              <span className="tabular-nums">满分 {item.maxScore} 分</span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                低于 {Math.round((item.requireCommentBelowRatio ?? 0.8) * 100)}%
                                必填说明
                              </span>
                            </>
                          )}
                          {item.itemType === 'PASS_FAIL' && (
                            <span>
                              判定策略：
                              {AGGREGATION_RULE_LABELS[item.aggregationRule] ??
                                item.aggregationRule}
                            </span>
                          )}
                          {item.itemType === 'THRESHOLD' && (
                            <span className="tabular-nums">
                              达标门槛 {item.operator ?? '>='} {item.targetValue ?? 0}{' '}
                              {item.unit ?? ''} ·{' '}
                              {AGGREGATION_RULE_LABELS[item.aggregationRule] ??
                                item.aggregationRule}
                            </span>
                          )}
                          {item.itemType === 'TEXT' && (
                            <span>{item.required ? '必填定性评审意见' : '选填定性评审意见'}</span>
                          )}

                          {sopText && (
                            <>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => setOpenSopItemId(isSopOpen ? null : item.itemId)}
                                className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 font-medium whitespace-nowrap"
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                {isSopOpen ? '收起口径说明' : '查看评分说明'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Right Control by Item Type */}
                      {item.itemType === 'SCORE' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="range"
                            min={0}
                            max={item.maxScore ?? 0}
                            step={rubric.scoreStep}
                            disabled={readOnly}
                            value={entry.scoreValue ?? 0}
                            onChange={(e) =>
                              updateItem(item, { scoreValue: Number(e.target.value) })
                            }
                            className="w-28 accent-blue-600"
                          />
                          <div className="flex items-center border border-slate-300 rounded-md overflow-hidden bg-white">
                            <input
                              type="number"
                              min={0}
                              max={item.maxScore ?? 0}
                              step={rubric.scoreStep}
                              disabled={readOnly}
                              value={entry.scoreValue ?? 0}
                              onChange={(e) => {
                                const raw = Number(e.target.value);
                                if (!Number.isNaN(raw)) {
                                  const clamped = Math.max(0, Math.min(item.maxScore ?? 0, raw));
                                  updateItem(item, { scoreValue: clamped });
                                }
                              }}
                              className="w-16 px-2 py-1.5 text-sm font-mono tabular-nums text-right text-slate-900 focus:outline-none"
                            />
                            <span className="px-2 py-1.5 text-xs font-mono tabular-nums text-slate-400 bg-slate-50 border-l border-slate-200">
                              /{item.maxScore ?? 0}
                            </span>
                          </div>
                        </div>
                      )}

                      {item.itemType === 'PASS_FAIL' && (
                        <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => updateItem(item, { passedValue: true })}
                            className={`inline-flex items-center gap-1 px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                              entry.passedValue !== false
                                ? 'bg-emerald-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            通过
                          </button>
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => updateItem(item, { passedValue: false })}
                            className={`inline-flex items-center gap-1 px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                              entry.passedValue === false
                                ? 'bg-red-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <X className="w-3.5 h-3.5" />
                            不通过
                          </button>
                        </div>
                      )}

                      {item.itemType === 'THRESHOLD' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center border border-slate-300 rounded-md overflow-hidden bg-white">
                            <input
                              type="number"
                              step="any"
                              disabled={readOnly}
                              value={entry.metricValue ?? 0}
                              onChange={(e) => {
                                const raw = Number(e.target.value);
                                if (!Number.isNaN(raw)) {
                                  updateItem(item, { metricValue: raw });
                                }
                              }}
                              className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums text-right text-slate-900 focus:outline-none"
                            />
                            {item.unit && (
                              <span className="px-2 py-1.5 text-xs font-mono text-slate-500 bg-slate-50 border-l border-slate-200">
                                {item.unit}
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-xs font-medium whitespace-nowrap tabular-nums ${
                              thresholdOk ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {thresholdOk ? '已达标' : '未达标'}
                          </span>
                        </div>
                      )}
                    </div>

                    {isSopOpen && sopText && (
                      <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                        {sopText}
                      </div>
                    )}

                    {/* Item Comment */}
                    <div>
                      <textarea
                        rows={item.itemType === 'TEXT' ? 3 : needsComment ? 2 : 1}
                        disabled={readOnly}
                        value={entry.comment}
                        onChange={(e) => updateItem(item, { comment: e.target.value })}
                        placeholder={
                          item.itemType === 'TEXT'
                            ? '请输入针对该定性评估项的专业意见与建议...'
                            : needsComment
                              ? '当前填报未达标/低于阈值，请务必写明具体问题描述与整改依据...'
                              : '选填：补充本项评审意见'
                        }
                        className={`w-full rounded-md border px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 ${
                          commentMissing
                            ? 'border-red-300 bg-red-50/40 focus:ring-red-200 text-slate-900'
                            : 'border-slate-200 bg-white focus:ring-blue-100 focus:border-blue-400 text-slate-800'
                        }`}
                      />
                      {commentMissing && (
                        <div className="mt-1 flex items-center gap-1 text-xs text-red-600">
                          <AlertCircle className="w-3.5 h-3.5" />
                          <span>
                            {item.itemType === 'TEXT'
                              ? '该定性评议项为必填项，提交前请填写意见内容'
                              : '触发必填说明条件（低于阈值或未通过），提交前请填写理由'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {/* Overall Comment */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
        <label className="block text-sm font-semibold text-slate-900">
          综合评审结论与建议{' '}
          {rubric.requireOverallComment && <span className="text-red-600">*</span>}
        </label>
        <textarea
          rows={3}
          disabled={readOnly}
          value={overallComment}
          onChange={(e) => onChangeOverallComment(e.target.value)}
          placeholder="请汇总核心结论、突出风险与后续改进建议..."
          className="w-full rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-400"
        />
      </section>
    </div>
  );
}
