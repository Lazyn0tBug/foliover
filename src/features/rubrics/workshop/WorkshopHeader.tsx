import { AlertTriangle, ArrowLeft, Save, Sparkles } from 'lucide-react';
import type {
  HybridRubricSchemaDTO,
  HybridRubricValidationResult,
} from '../../../../packages/rubric-core/src/index.ts';
import { summarizeRubricItems, summarizeVerdictRule } from './rubric-draft.ts';
import type { WorkshopRubric } from './RubricWorkshop.tsx';
import {
  baselineKindLabel,
  isTemporaryBaseline,
  TEMPORARY_BADGE_CLASS,
} from '../baseline/baseline.ts';
import { FeedbackNotice, type Feedback, Notice } from '../../../components/Notice.tsx';

/** 工作台顶栏：返回、名称与修订号、规则摘要、保存按钮与所在页面附加的操作。 */
export function WorkshopHeader({
  rubric,
  name,
  schemaJson,
  maxScoreSum,
  closeLabel,
  onBack,
  isDraft,
  saving,
  canSave,
  onSave,
  headerSlot,
}: {
  rubric: WorkshopRubric;
  name: string;
  schemaJson: HybridRubricSchemaDTO;
  maxScoreSum: number;
  closeLabel: string;
  onBack: () => void;
  isDraft: boolean;
  saving: boolean;
  canSave: boolean;
  onSave: () => void;
  headerSlot?: React.ReactNode;
}) {
  const stMeta = baselineKindLabel(rubric);
  const temporary = isTemporaryBaseline(rubric);

  return (
    <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {closeLabel}
        </button>
        <span className="text-slate-300">|</span>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-slate-900 truncate">{name}</span>
            <span className="font-mono text-xs text-slate-500">
              {rubric.code} · 修订 {rubric.revision}
            </span>
            <span
              className={temporary ? TEMPORARY_BADGE_CLASS : `text-xs font-medium ${stMeta.tone}`}
            >
              {stMeta.label}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-2">
            <span>{summarizeVerdictRule(schemaJson)}</span>
            <span aria-hidden="true">·</span>
            <span>总满分 {maxScoreSum} 分</span>
            <span aria-hidden="true">·</span>
            <span>{summarizeRubricItems(schemaJson)}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isDraft && (
          <button
            type="button"
            onClick={onSave}
            disabled={saving || !canSave}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? '保存中...' : '保存'}
          </button>
        )}
        {headerSlot}
      </div>
    </div>
  );
}

/** 顶栏下的提示：Excel 导入的 AI 推断说明、操作结果、结构与公式错误。 */
export function WorkshopNotices({
  rubric,
  banner,
  schemaCheck,
}: {
  rubric: WorkshopRubric;
  banner: Feedback | null;
  schemaCheck: HybridRubricValidationResult;
}) {
  const meta = rubric.sourceMetaJson;
  // AI 编译推断：每项是 { itemId, title, inferredType, inferredRule, reason }（旧数据可能是字符串）
  const aiInferences = Array.isArray(meta?.aiInferences) ? meta.aiInferences : [];
  const compileDegraded = Boolean(meta?.degraded);

  return (
    <>
      {/* AI Compilation Trace Banner (for Excel compiled rubrics) */}
      {(aiInferences.length > 0 || compileDegraded) && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-blue-600" />
              Excel AI 编译推断说明
              {meta?.fileName ? `（来源：${String(meta.fileName)}）` : ''}
            </div>
            {compileDegraded && (
              <span className="text-amber-700 font-medium inline-flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                未接入外部大模型，已使用本地确定性规则引擎降级解析，请人工复核项类型与聚合策略
              </span>
            )}
          </div>
          {aiInferences.length > 0 && (
            <ul className="space-y-1.5">
              {aiInferences.map((inf, idx) => {
                // 兼容旧数据里直接存字符串的情况
                const e = (inf ?? {}) as {
                  title?: string;
                  itemId?: string;
                  inferredRule?: string;
                  reason?: string;
                };
                const label = e.title ?? e.itemId ?? '评估项';
                return (
                  <li key={idx} className="flex flex-wrap gap-x-1.5 text-slate-600">
                    <span className="font-medium text-slate-700">「{label}」</span>
                    <span>{e.inferredRule}</span>
                    {e.reason ? <span className="text-slate-400">（{e.reason}）</span> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <FeedbackNotice feedback={banner} />

      {!schemaCheck.valid && (
        <Notice tone="warning">结构有错误，改正后才能保存：{schemaCheck.errors.join('；')}</Notice>
      )}
      {schemaCheck.formulaErrors.length > 0 && (
        <Notice>
          <div className="space-y-1">
            <div className="font-medium">
              有 {schemaCheck.formulaErrors.length} 个公式有错误（可以先保存，确认前须改正）：
            </div>
            <ul className="list-disc pl-5">
              {schemaCheck.formulaErrors.map((f) => (
                <li key={f.itemId}>
                  「{f.title}」{f.message}
                  {f.position !== undefined ? `（第 ${f.position + 1} 个字符）` : ''}
                </li>
              ))}
            </ul>
          </div>
        </Notice>
      )}
    </>
  );
}
