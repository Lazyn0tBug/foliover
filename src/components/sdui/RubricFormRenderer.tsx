import { useMemo, useState } from 'react';
import { AlertCircle, BookOpen, Check, X } from 'lucide-react';
import {
  describeItemRule,
  itemMaxScore,
  itemSource,
  parseSopAnchors,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type ItemScoreDTO,
  type ObjectiveEntryItemDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { formatObjectiveCounts } from '../../lib/labels.ts';

interface RubricFormRendererProps {
  rubric: HybridRubricSchemaDTO;
  sopMarkdown: string;
  /** 专家评分各项（只含主观项；未填的项可以缺省） */
  scoreItems: ItemScoreDTO[];
  overallComment: string;
  /** 业务管理员开评前录入的客观数据（开评后冻结，这里只读展示） */
  objectiveItems?: ObjectiveEntryItemDTO[];
  readOnly?: boolean;
  previewMode?: boolean;
  onChangeScoreItems: (next: ItemScoreDTO[]) => void;
  onChangeOverallComment: (next: string) => void;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 专家评分表：只填主观项（计分、通过、意见）；客观项由业务管理员在开评前录入，这里只读展示。
 * 服务端不设草稿：未打分的项保持空白，提交时由后端按评分模型校验必填。
 * 未提交内容的浏览器暂存由评分页（ExecutionScoringView）负责，本组件只管显示与修改。
 */
export function RubricFormRenderer({
  rubric,
  sopMarkdown,
  scoreItems,
  overallComment,
  objectiveItems = [],
  readOnly = false,
  previewMode = false,
  onChangeScoreItems,
  onChangeOverallComment,
}: RubricFormRendererProps) {
  const [openSopItemId, setOpenSopItemId] = useState<string | null>(null);
  const sopMap = useMemo(() => parseSopAnchors(sopMarkdown), [sopMarkdown]);

  const lookup = useMemo(
    () => new Map(scoreItems.map((r) => [r.itemId, r] as const)),
    [scoreItems],
  );
  const objectiveLookup = useMemo(
    () => new Map(objectiveItems.map((v) => [v.itemId, v] as const)),
    [objectiveItems],
  );

  const allItems = useMemo(() => rubric.dimensions.flatMap((d) => d.items), [rubric]);

  const summary = useMemo(() => {
    let subjectiveSum = 0;
    let subjectiveMax = 0;
    let bonusSum = 0;
    let maxScoreSum = 0;
    let unscored = 0;
    let passCount = 0;
    let failedPass = 0;
    for (const it of allItems) {
      const max = itemMaxScore(it);
      if (max !== undefined && !it.bonus) maxScoreSum += max;
      if (it.scoring.method === 'EXPERT_SCORE') {
        const v = lookup.get(it.itemId)?.score;
        if (typeof v !== 'number') unscored += 1;
        if (it.bonus) bonusSum += v ?? 0;
        else {
          subjectiveSum += v ?? 0;
          subjectiveMax += it.scoring.maxScore;
        }
      } else if (it.scoring.method === 'EXPERT_PASS') {
        passCount += 1;
        if (lookup.get(it.itemId)?.passed === false) failedPass += 1;
      }
    }
    return {
      subjectiveSum: round2(subjectiveSum),
      subjectiveMax: round2(subjectiveMax),
      bonusSum: round2(bonusSum),
      maxScoreSum: round2(maxScoreSum),
      unscored,
      passCount,
      failedPass,
    };
  }, [allItems, lookup]);

  const updateItem = (item: HybridRubricItemDTO, patch: Partial<ItemScoreDTO>) => {
    const next: ItemScoreDTO[] = [];
    for (const it of allItems) {
      if (itemSource(it) !== 'SUBJECTIVE') continue;
      const cur = lookup.get(it.itemId);
      if (it.itemId === item.itemId) {
        next.push({ itemId: it.itemId, comment: '', ...cur, ...patch });
      } else if (cur) {
        next.push(cur);
      }
    }
    onChangeScoreItems(next);
  };

  const hasSubjectiveScore = allItems.some(
    (it) => it.scoring.method === 'EXPERT_SCORE' && !it.bonus,
  );
  const hasBonus = allItems.some((it) => it.scoring.method === 'EXPERT_SCORE' && it.bonus);

  return (
    <div className="space-y-5">
      {/* 汇总条 */}
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5">
          <div className="text-sm font-semibold text-slate-900">
            {previewMode ? '评分表预览（专家填报视图）' : '专家评分表'}
          </div>
          <div className="text-xs text-slate-500">
            {summary.maxScoreSum > 0
              ? `打分步长 ${rubric.scoreStep} 分 · 总满分 ${summary.maxScoreSum} 分${
                  rubric.verdictRule.passScore !== undefined
                    ? ` · 及格线 ${rubric.verdictRule.passScore} 分`
                    : ''
                }`
              : '只有通过项与意见项 · 不计总分'}
          </div>
        </div>

        <div className="flex items-center gap-6">
          {summary.passCount > 0 && (
            <div className="text-right">
              <div className="text-[11px] text-slate-500">我的通过项判定</div>
              <div
                className={`text-sm font-semibold tabular-nums mt-0.5 ${
                  summary.failedPass > 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {summary.failedPass > 0
                  ? `${summary.failedPass} / ${summary.passCount} 项判不通过`
                  : `${summary.passCount} 项`}
              </div>
            </div>
          )}

          {hasSubjectiveScore && (
            <div className="flex items-baseline gap-1.5">
              <span className="text-xs text-slate-500">我的主观打分</span>
              <span className="text-2xl font-bold font-mono tabular-nums text-blue-700">
                {summary.subjectiveSum}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-400">
                / {summary.subjectiveMax}
              </span>
              {hasBonus && (
                <span className="text-xs font-mono tabular-nums text-violet-700">
                  +加分 {summary.bonusSum}
                </span>
              )}
            </div>
          )}
          {!readOnly && summary.unscored > 0 && (
            <div className="text-xs text-amber-700">还有 {summary.unscored} 项未打分</div>
          )}
        </div>
      </div>

      {rubric.dimensions.map((dim) => {
        const dimScoreItems = dim.items.filter(
          (it) => it.scoring.method === 'EXPERT_SCORE' && !it.bonus,
        );
        const dimMax = dimScoreItems.reduce((acc, it) => acc + (itemMaxScore(it) ?? 0), 0);
        const dimSum = dimScoreItems.reduce(
          (acc, it) => acc + (lookup.get(it.itemId)?.score ?? 0),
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
                  主观小计 <span className="font-semibold text-slate-900">{round2(dimSum)}</span> /{' '}
                  {dimMax}
                </div>
              )}
            </div>

            <div className="divide-y divide-slate-100">
              {dim.items.map((item) => {
                const s = item.scoring;
                const entry = lookup.get(item.itemId);
                const comment = entry?.comment ?? '';
                const sopText = sopMap[item.sopAnchor] || sopMap[item.itemId];
                const isSopOpen = openSopItemId === item.itemId;

                let needsComment = false;
                if (s.method === 'EXPERT_SCORE') {
                  const ratio = s.requireCommentBelowRatio ?? 0.8;
                  needsComment =
                    typeof entry?.score === 'number' && entry.score + 1e-6 < s.maxScore * ratio;
                } else if (s.method === 'EXPERT_PASS') {
                  needsComment = entry?.passed === false && s.requireCommentWhenFailed !== false;
                } else if (s.method === 'EXPERT_COMMENT') {
                  needsComment = true;
                }
                const commentMissing = !readOnly && needsComment && comment.trim().length === 0;
                const objective =
                  s.method === 'OBJECTIVE' ? objectiveLookup.get(item.itemId) : undefined;
                const commentRatio =
                  s.method === 'EXPERT_SCORE' ? (s.requireCommentBelowRatio ?? 0.8) : 0;

                return (
                  <div key={item.itemId} className="p-5 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-slate-900">{item.title}</span>
                          {item.bonus && (
                            <span className="text-xs font-semibold text-violet-700">· 加分项</span>
                          )}
                          {(s.method === 'EXPERT_PASS' ||
                            (s.method === 'OBJECTIVE' && s.kind === 'PASS_FAIL')) && (
                            <span className="text-xs font-semibold text-amber-700">
                              · 通过项（不通过即本次评审不通过）
                            </span>
                          )}
                          {s.method === 'OBJECTIVE' && (
                            <span className="text-xs font-semibold text-slate-500">
                              · 客观项（由录入人录入）
                            </span>
                          )}
                          {item.categoryTag && (
                            <span className="text-xs font-mono text-slate-400">
                              · {item.categoryTag}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="tabular-nums">{describeItemRule(item)}</span>
                          {commentRatio > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                低于满分 {Math.round(commentRatio * 100)}% 须写说明
                              </span>
                            </>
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
                                {isSopOpen ? '收起评分说明' : '查看评分说明'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {s.method === 'EXPERT_SCORE' && (
                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="range"
                            min={0}
                            max={s.maxScore}
                            step={rubric.scoreStep}
                            disabled={readOnly}
                            value={entry?.score ?? 0}
                            onChange={(e) => updateItem(item, { score: Number(e.target.value) })}
                            className="w-28 accent-blue-600"
                            aria-label={`${item.title} 打分`}
                          />
                          <div className="flex items-center border border-slate-300 rounded-md overflow-hidden bg-white">
                            <input
                              type="number"
                              min={0}
                              max={s.maxScore}
                              step={rubric.scoreStep}
                              disabled={readOnly}
                              value={entry?.score ?? ''}
                              placeholder="未打分"
                              onChange={(e) => {
                                if (e.target.value === '') {
                                  updateItem(item, { score: undefined });
                                  return;
                                }
                                const raw = Number(e.target.value);
                                if (!Number.isNaN(raw)) {
                                  updateItem(item, {
                                    score: Math.max(0, Math.min(s.maxScore, raw)),
                                  });
                                }
                              }}
                              className="w-20 px-2 py-1.5 text-sm font-mono tabular-nums text-right text-slate-900 focus:outline-none"
                            />
                            <span className="px-2 py-1.5 text-xs font-mono tabular-nums text-slate-400 bg-slate-50 border-l border-slate-200">
                              /{s.maxScore}
                            </span>
                          </div>
                        </div>
                      )}

                      {s.method === 'EXPERT_PASS' && (
                        <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={readOnly}
                            onClick={() => updateItem(item, { passed: true })}
                            className={`inline-flex items-center gap-1 px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                              entry?.passed === true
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
                            onClick={() => updateItem(item, { passed: false })}
                            className={`inline-flex items-center gap-1 px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                              entry?.passed === false
                                ? 'bg-red-600 text-white'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <X className="w-3.5 h-3.5" />
                            不通过
                          </button>
                        </div>
                      )}

                      {s.method === 'OBJECTIVE' && (
                        <div className="text-xs text-right shrink-0 space-y-0.5">
                          {objective?.value?.complete && objective.value.result ? (
                            objective.value.notApplicable ? (
                              <div className="font-semibold text-slate-500">
                                不适用
                                {s.kind === 'SCORE'
                                  ? `（按 ${objective.value.result.score ?? 0} 分计）`
                                  : '（不参与判定）'}
                              </div>
                            ) : (
                              <>
                                <div className="text-slate-600">
                                  {formatObjectiveCounts(objective.value, s.unit)}
                                </div>
                                <div
                                  className={`font-semibold tabular-nums ${
                                    objective.value.result.passed === false
                                      ? 'text-red-700'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {s.kind === 'SCORE'
                                    ? `得分 ${objective.value.result.score ?? '—'} / ${s.maxScore ?? '—'}`
                                    : objective.value.result.passed
                                      ? '通过'
                                      : '不通过'}
                                </div>
                              </>
                            )
                          ) : (
                            <div className="text-slate-400">
                              {previewMode ? '开评前由业务管理员录入' : '尚未录入'}
                            </div>
                          )}
                          {objective?.value?.comment && (
                            <div className="text-[11px] text-slate-500 max-w-[220px] ml-auto">
                              {objective.value.comment}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {isSopOpen && sopText && (
                      <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                        {sopText}
                      </div>
                    )}

                    {s.method !== 'OBJECTIVE' && (
                      <div>
                        <textarea
                          rows={s.method === 'EXPERT_COMMENT' ? 3 : needsComment ? 2 : 1}
                          disabled={readOnly}
                          value={comment}
                          onChange={(e) => updateItem(item, { comment: e.target.value })}
                          placeholder={
                            s.method === 'EXPERT_COMMENT'
                              ? '请填写对该项的意见与建议...'
                              : needsComment
                                ? '得分偏低或判不通过，请写明具体问题与依据...'
                                : '选填：补充本项说明'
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
                              {s.method === 'EXPERT_COMMENT'
                                ? '意见项必填，提交前请填写'
                                : '得分低于说明线或判不通过，提交前请填写理由'}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
        <label className="block text-sm font-semibold text-slate-900">
          总体评语 {rubric.requireOverallComment && <span className="text-red-600">*</span>}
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
