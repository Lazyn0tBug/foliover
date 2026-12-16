import { useState } from 'react';
import {
  objectiveNotApplicableScore,
  templateToFormula,
  type FormulaTemplateKind,
  type ObjectiveMethodDTO,
} from '../../../packages/rubric-core/src/index.ts';

/**
 * v7.2 客观项编辑（P5.2 精简版）：客观数据按「应完成 / 已完成」个数录入。
 * 这里只提供三个常用范本：完成率计分、完成率达标、个数达标；
 * 阶梯计分、按差额扣分与自定义公式由 Excel 导入或 AI 助手生成，公式编辑台在 P5.3 提供。
 */

type EditableTemplate = Extract<FormulaTemplateKind, 'RATE_SCORE' | 'RATE_PASS' | 'COUNT_PASS'>;

const EDITABLE_TEMPLATES: Record<'SCORE' | 'PASS_FAIL', EditableTemplate[]> = {
  SCORE: ['RATE_SCORE'],
  PASS_FAIL: ['RATE_PASS', 'COUNT_PASS'],
};

const TEMPLATE_LABELS: Record<EditableTemplate, string> = {
  RATE_SCORE: '按完成率给分（完成率 × 满分，最多满分）',
  RATE_PASS: '完成率达到某个百分比即通过',
  COUNT_PASS: '已完成个数达到要求即通过',
};

function isEditableTemplate(kind: unknown): kind is EditableTemplate {
  return kind === 'RATE_SCORE' || kind === 'RATE_PASS' || kind === 'COUNT_PASS';
}

/** 新增客观项时的默认设置：个数达标（已完成 >= 应完成） */
export function defaultObjectiveScoring(): ObjectiveMethodDTO {
  return {
    method: 'OBJECTIVE',
    kind: 'PASS_FAIL',
    formula: templateToFormula('COUNT_PASS', {}).formula,
    template: { kind: 'COUNT_PASS', params: {} },
  };
}

function defaultParams(kind: EditableTemplate): Record<string, unknown> {
  return kind === 'RATE_PASS' ? { minRate: 80 } : {};
}

interface Props {
  scoring: ObjectiveMethodDTO;
  bonus: boolean;
  disabled: boolean;
  onChange: (next: ObjectiveMethodDTO) => void;
}

export function ObjectiveItemEditor({ scoring, bonus, disabled, onChange }: Props) {
  const [error, setError] = useState<string | null>(null);
  const tpl = scoring.template;
  const editable = isEditableTemplate(tpl?.kind);

  /** 换范本或参数：重新生成公式；参数不合法时不改动，只提示 */
  const rebuild = (
    kind: 'SCORE' | 'PASS_FAIL',
    tplKind: EditableTemplate,
    params: Record<string, unknown>,
    maxScore?: number,
  ) => {
    try {
      const { formula } = templateToFormula(tplKind, params, maxScore);
      setError(null);
      const next: ObjectiveMethodDTO = {
        method: 'OBJECTIVE',
        kind,
        ...(kind === 'SCORE' ? { maxScore: maxScore ?? 10 } : {}),
        ...(scoring.unit ? { unit: scoring.unit } : {}),
        ...(scoring.allowNotApplicable ? { allowNotApplicable: true } : {}),
        ...(kind === 'SCORE' &&
        scoring.allowNotApplicable &&
        scoring.notApplicableScore !== undefined
          ? { notApplicableScore: Math.min(scoring.notApplicableScore, maxScore ?? 10) }
          : {}),
        formula,
        template: { kind: tplKind, params },
      };
      onChange(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** 只改单位、「/」设置等不影响公式的字段 */
  const patch = (fields: Partial<ObjectiveMethodDTO>) => {
    const next: ObjectiveMethodDTO = { ...scoring, ...fields };
    if (!next.unit) delete next.unit;
    if (!next.allowNotApplicable) {
      delete next.allowNotApplicable;
      delete next.notApplicableScore;
    }
    if (next.notApplicableScore === undefined) delete next.notApplicableScore;
    onChange(next);
  };

  const params = (tpl?.params ?? {}) as { minRate?: number; minCount?: number };
  const naDefault = objectiveNotApplicableScore({
    bonus,
    scoring: { ...scoring, allowNotApplicable: true, notApplicableScore: undefined },
  });

  return (
    <div className="md:col-span-12 space-y-2">
      <div className="text-[11px] text-slate-500">
        客观项：业务管理员在开评前录入「应完成」「已完成」两个个数，系统算出完成率并按公式给出结果。
      </div>

      {editable ? (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
          <div className="md:col-span-2">
            <label className="block text-[11px] text-slate-500 mb-1">结果</label>
            <select
              disabled={disabled}
              value={scoring.kind}
              onChange={(e) => {
                const kind = e.target.value as 'SCORE' | 'PASS_FAIL';
                const tplKind = EDITABLE_TEMPLATES[kind][0];
                rebuild(kind, tplKind, defaultParams(tplKind), scoring.maxScore ?? 10);
              }}
              className="w-full rounded border border-slate-300 bg-white px-2 py-1"
            >
              <option value="PASS_FAIL">通过 / 不通过</option>
              <option value="SCORE">计分</option>
            </select>
          </div>
          <div className="md:col-span-5">
            <label className="block text-[11px] text-slate-500 mb-1">规则</label>
            <select
              disabled={disabled}
              value={tpl!.kind}
              onChange={(e) => {
                const tplKind = e.target.value as EditableTemplate;
                rebuild(scoring.kind, tplKind, defaultParams(tplKind), scoring.maxScore);
              }}
              className="w-full rounded border border-slate-300 bg-white px-2 py-1"
            >
              {EDITABLE_TEMPLATES[scoring.kind].map((k) => (
                <option key={k} value={k}>
                  {TEMPLATE_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          {scoring.kind === 'SCORE' && (
            <div className="md:col-span-2">
              <label className="block text-[11px] text-slate-500 mb-1">满分</label>
              <input
                type="number"
                min={0.5}
                step={0.5}
                disabled={disabled}
                value={scoring.maxScore ?? ''}
                onChange={(e) => {
                  if (e.target.value === '') return;
                  rebuild(
                    'SCORE',
                    tpl!.kind as EditableTemplate,
                    tpl!.params,
                    Number(e.target.value),
                  );
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
              />
            </div>
          )}
          {tpl!.kind === 'RATE_PASS' && (
            <div className="md:col-span-2">
              <label className="block text-[11px] text-slate-500 mb-1">完成率至少（%）</label>
              <input
                type="number"
                min={0}
                step="any"
                disabled={disabled}
                value={params.minRate ?? ''}
                onChange={(e) => {
                  if (e.target.value === '') return;
                  rebuild('PASS_FAIL', 'RATE_PASS', { minRate: Number(e.target.value) });
                }}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
              />
            </div>
          )}
          {tpl!.kind === 'COUNT_PASS' && (
            <div className="md:col-span-3">
              <label className="block text-[11px] text-slate-500 mb-1">
                已完成至少（留空为达到应完成）
              </label>
              <input
                type="number"
                min={0}
                step={1}
                disabled={disabled}
                value={params.minCount ?? ''}
                onChange={(e) =>
                  rebuild(
                    'PASS_FAIL',
                    'COUNT_PASS',
                    e.target.value === '' ? {} : { minCount: Number(e.target.value) },
                  )
                }
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
              />
            </div>
          )}
        </div>
      ) : (
        <div className="text-slate-600 space-y-1">
          <div>
            客观{scoring.kind === 'SCORE' ? `计分项（满分 ${scoring.maxScore ?? '-'}）` : '通过项'}
            ，公式：<span className="font-mono ml-1">{scoring.formula}</span>
          </div>
          <div className="text-[11px] text-slate-500">
            阶梯计分、按差额扣分与自定义公式目前只能通过 Excel 导入或 AI
            助手调整，公式编辑稍后提供；单位与「/」设置可在下面修改。
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
        <div className="md:col-span-2">
          <label className="block text-[11px] text-slate-500 mb-1">个数单位</label>
          <input
            type="text"
            maxLength={10}
            disabled={disabled}
            value={scoring.unit ?? ''}
            onChange={(e) => patch({ unit: e.target.value.trim() || undefined })}
            placeholder="如 个 / 篇"
            className="w-full rounded border border-slate-300 bg-white px-2 py-1"
          />
        </div>
        <div className="md:col-span-4">
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 pb-1">
            <input
              type="checkbox"
              disabled={disabled}
              checked={scoring.allowNotApplicable === true}
              onChange={(e) => patch({ allowNotApplicable: e.target.checked || undefined })}
            />
            <span>允许填「/」（本项不适用）</span>
          </label>
        </div>
        {scoring.allowNotApplicable && scoring.kind === 'SCORE' && (
          <div className="md:col-span-3">
            <label className="block text-[11px] text-slate-500 mb-1">
              填「/」时得分（留空为 {naDefault ?? 0} 分）
            </label>
            <input
              type="number"
              min={0}
              max={scoring.maxScore}
              step={0.5}
              disabled={disabled}
              value={scoring.notApplicableScore ?? ''}
              onChange={(e) =>
                patch({
                  notApplicableScore: e.target.value === '' ? undefined : Number(e.target.value),
                })
              }
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
            />
          </div>
        )}
        {scoring.allowNotApplicable && scoring.kind === 'PASS_FAIL' && (
          <div className="md:col-span-6 text-[11px] text-slate-500 pb-1">
            填「/」时本项不参与通过判定。
          </div>
        )}
      </div>

      {editable && (
        <div className="text-[11px] text-slate-500">
          公式：<span className="font-mono">{scoring.formula}</span>
        </div>
      )}
      {error && <div className="text-[11px] text-red-600">{error}</div>}
    </div>
  );
}
