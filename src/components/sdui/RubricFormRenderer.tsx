import { useMemo, useState } from 'react';
import { BookOpen, AlertCircle, FileSearch, Sparkles } from 'lucide-react';
import {
  calculateSubmissionTotal,
  parseSopAnchors,
  type ScoringRubricSchemaDTO,
  type SubmissionScoresDTO,
} from '../../../packages/rubric-core/src/index.ts';

interface RubricFormRendererProps {
  rubric: ScoringRubricSchemaDTO;
  sopMarkdown: string;
  scores: SubmissionScoresDTO;
  overallComment: string;
  readOnly?: boolean;
  previewMode?: boolean;
  onChangeScores: (next: SubmissionScoresDTO) => void;
  onChangeOverallComment: (next: string) => void;
}

/**
 * V2 Reserved Slot: Online PDF/Document Viewer with watermark & page jump (DOC-06 §5.1)
 */
export function DocumentPreviewSlot() {
  return (
    <div className="border border-dashed border-slate-300 bg-slate-50/70 rounded-lg p-4 text-xs text-slate-500 flex items-center gap-3">
      <FileSearch className="w-4 h-4 text-slate-400 shrink-0" />
      <div>
        <div className="font-medium text-slate-700">材料在线定位预览插槽（V2 启用）</div>
        <div className="mt-0.5">当前 V1 阶段请通过上方材料清单下载文档至本地审阅；V2 接入离线 PDF 渲染与页码定位后将在此处直接展开。</div>
      </div>
    </div>
  );
}

/**
 * V2 Reserved Slot: AI Reference Score & Page Citation Slot (DOC-06 §5.1)
 */
export function AiSuggestionSlot() {
  return (
    <div className="border border-dashed border-slate-300 bg-slate-50/70 rounded-lg p-4 text-xs text-slate-500 flex items-center gap-3">
      <Sparkles className="w-4 h-4 text-slate-400 shrink-0" />
      <div>
        <div className="font-medium text-slate-700">AI 辅助预审参考意见插槽（V2 启用）</div>
        <div className="mt-0.5">V1 阶段坚持纯人工独立评审；V2 开启多模态预审后将在此展示带原文页码的参考建议（AI 参考分永不计入成绩）。</div>
      </div>
    </div>
  );
}

export function RubricFormRenderer({
  rubric,
  sopMarkdown,
  scores,
  overallComment,
  readOnly = false,
  previewMode = false,
  onChangeScores,
  onChangeOverallComment,
}: RubricFormRendererProps) {
  const [openSopItemId, setOpenSopItemId] = useState<string | null>(null);
  const sopMap = useMemo(() => parseSopAnchors(sopMarkdown), [sopMarkdown]);

  const totalScore = useMemo(() => calculateSubmissionTotal(rubric, scores), [rubric, scores]);

  const scoreLookup = useMemo(() => {
    const map = new Map<string, { score: number; comment: string }>();
    for (const d of scores.dimensions) {
      for (const it of d.items) {
        map.set(it.itemId, { score: it.score, comment: it.comment });
      }
    }
    return map;
  }, [scores]);

  const updateItem = (dimensionId: string, itemId: string, patch: Partial<{ score: number; comment: string }>) => {
    const nextDims = rubric.dimensions.map((d) => {
      const existingDim = scores.dimensions.find((sd) => sd.dimensionId === d.dimensionId);
      return {
        dimensionId: d.dimensionId,
        items: d.items.map((it) => {
          const cur = existingDim?.items.find((si) => si.itemId === it.itemId) ?? {
            itemId: it.itemId,
            score: it.maxScore,
            comment: '',
          };
          if (d.dimensionId === dimensionId && it.itemId === itemId) {
            return { ...cur, ...patch };
          }
          return cur;
        }),
      };
    });
    onChangeScores({ dimensions: nextDims });
  };

  return (
    <div className="space-y-6">
      {/* Live Score Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-lg px-5 py-4">
        <div className="space-y-0.5">
          <div className="text-sm font-semibold text-slate-900">
            {previewMode ? '表单实时预览（模拟专家打分视图）' : '专家独立评分表'}
          </div>
          <div className="text-xs text-slate-500">
            打分步长 {rubric.scoreStep} 分 · 满分 100 分 · 低于规定比例须填写扣分理由
          </div>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-xs text-slate-500">当前个人总分</span>
          <span className="text-2xl font-bold font-mono tabular-nums text-blue-700">{totalScore.toFixed(1)}</span>
          <span className="text-xs font-mono tabular-nums text-slate-400">/ 100</span>
        </div>
      </div>

      {/* Dimensions */}
      {rubric.dimensions.map((dim) => {
        const dimTotal = dim.items.reduce((acc, it) => acc + (scoreLookup.get(it.itemId)?.score ?? it.maxScore), 0);
        return (
          <section key={dim.dimensionId} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 bg-slate-50 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">{dim.title}</h3>
              <div className="text-xs font-mono tabular-nums text-slate-600">
                维度得分 <span className="font-semibold text-slate-900">{dimTotal.toFixed(1)}</span> / {dim.maxScore}
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {dim.items.map((item) => {
                const entry = scoreLookup.get(item.itemId) ?? { score: item.maxScore, comment: '' };
                const threshold = item.maxScore * item.requireCommentBelowRatio;
                const needsComment = entry.score + 1e-6 < threshold;
                const commentMissing = needsComment && entry.comment.trim().length === 0;
                const sopText = sopMap[item.sopAnchor] || sopMap[item.itemId];
                const isSopOpen = openSopItemId === item.itemId;

                return (
                  <div key={item.itemId} className="p-5 space-y-3">
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-slate-900">{item.title}</span>
                          {item.categoryTag && (
                            <span className="text-xs text-slate-400">· {item.categoryTag}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-500">
                          <span className="tabular-nums">满分 {item.maxScore} 分</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            低于 {Math.round(item.requireCommentBelowRatio * 100)}%（{Math.round(threshold * 100) / 100} 分）必填理由
                          </span>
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

                      {/* Numeric Score Input */}
                      <div className="flex items-center gap-2 shrink-0">
                        <input
                          type="range"
                          min={0}
                          max={item.maxScore}
                          step={rubric.scoreStep}
                          disabled={readOnly}
                          value={entry.score}
                          onChange={(e) =>
                            updateItem(dimensionIdOr(dim.dimensionId), item.itemId, { score: Number(e.target.value) })
                          }
                          className="w-28 accent-blue-600"
                        />
                        <div className="flex items-center border border-slate-300 rounded-md overflow-hidden bg-white">
                          <input
                            type="number"
                            min={0}
                            max={item.maxScore}
                            step={rubric.scoreStep}
                            disabled={readOnly}
                            value={entry.score}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              if (!Number.isNaN(raw)) {
                                const clamped = Math.max(0, Math.min(item.maxScore, raw));
                                updateItem(dim.dimensionId, item.itemId, { score: clamped });
                              }
                            }}
                            className="w-16 px-2 py-1.5 text-sm font-mono tabular-nums text-right text-slate-900 focus:outline-none"
                          />
                          <span className="px-2 py-1.5 text-xs font-mono tabular-nums text-slate-400 bg-slate-50 border-l border-slate-200">
                            /{item.maxScore}
                          </span>
                        </div>
                      </div>
                    </div>

                    {isSopOpen && sopText && (
                      <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                        {sopText}
                      </div>
                    )}

                    {/* Deduction / Item Comment */}
                    <div>
                      <textarea
                        rows={needsComment ? 2 : 1}
                        disabled={readOnly}
                        value={entry.comment}
                        onChange={(e) => updateItem(dim.dimensionId, item.itemId, { comment: e.target.value })}
                        placeholder={
                          needsComment
                            ? `当前得分低于 ${Math.round(threshold * 100) / 100} 分，请务必填写具体扣分理由与整改建议`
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
                          <span>该项得分低于满分 {Math.round(item.requireCommentBelowRatio * 100)}%，提交时必须填写扣分理由</span>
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
          综合评审意见 {rubric.requireOverallComment && <span className="text-red-600">*</span>}
        </label>
        <textarea
          rows={3}
          disabled={readOnly}
          value={overallComment}
          onChange={(e) => onChangeOverallComment(e.target.value)}
          placeholder="请归纳本项目在本阶段的核心优点、主要风险点及后续整改要求..."
          className="w-full rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-100 focus:border-blue-400"
        />
      </section>
    </div>
  );
}

function dimensionIdOr(id: string) {
  return id;
}
