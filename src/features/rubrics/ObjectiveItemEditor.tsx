import { useMemo, useState } from 'react';
import {
  DEFAULT_PASS_FORMULA_MODEL,
  checkFormula,
  evaluateObjectiveItem,
  formulaModel,
  formulaModelsFor,
  objectiveNotApplicableScore,
  type ObjectiveMethodDTO,
} from '../../../packages/rubric-core/src/index.ts';
import { errorMessage } from '../../lib/errors.ts';

/**
 * 客观项编辑：选一个公式模型得到起始公式，再按评分表改成实际的数字。
 * 公式用 Excel 语法（开头可带 =，分档用 IFS 或嵌套 IF），可引用 应完成、已完成、完成率、满分。
 * 输入时即时检查并标出出错位置；保存允许有错，评审确认与开评时必须没有错误。
 * 评分模型里只存公式，不记录用的是哪个公式模型。
 */

/** 新增客观项时的默认设置：个数达标（已完成 >= 应完成） */
export function defaultObjectiveScoring(): ObjectiveMethodDTO {
  return {
    method: 'OBJECTIVE',
    kind: 'PASS_FAIL',
    formula: formulaModel(DEFAULT_PASS_FORMULA_MODEL)?.starterFormula ?? '已完成 >= 应完成',
  };
}

interface Props {
  scoring: ObjectiveMethodDTO;
  bonus: boolean;
  disabled: boolean;
  onChange: (next: ObjectiveMethodDTO) => void;
}

const VARIABLE_HINT = '可用：应完成、已完成、完成率（百分数）、满分（计分项）';

export function ObjectiveItemEditor({ scoring, bonus, disabled, onChange }: Props) {
  const [testTarget, setTestTarget] = useState('');
  const [testActual, setTestActual] = useState('');
  const check = useMemo(
    () => checkFormula(scoring.formula, scoring.kind),
    [scoring.formula, scoring.kind],
  );

  const patch = (fields: Partial<ObjectiveMethodDTO>) => {
    const next: ObjectiveMethodDTO = { ...scoring, ...fields };
    if (!next.unit) delete next.unit;
    if (next.kind !== 'SCORE') {
      delete next.maxScore;
      delete next.notApplicableScore;
    }
    if (!next.allowNotApplicable) {
      delete next.allowNotApplicable;
      delete next.notApplicableScore;
    }
    if (next.notApplicableScore === undefined) delete next.notApplicableScore;
    onChange(next);
  };

  const quickTest = useMemo(() => {
    if (testTarget === '' || testActual === '') return null;
    try {
      const r = evaluateObjectiveItem(
        {
          itemId: 'quick_test',
          title: '本项',
          categoryTag: 'GENERAL',
          sopAnchor: 'quick_test',
          scoring,
        },
        { notApplicable: false, target: Number(testTarget), actual: Number(testActual) },
      );
      if (r.score !== undefined) return { ok: true, text: `得 ${r.score} 分` };
      return { ok: true, text: r.passed ? '通过' : '不通过' };
    } catch (e) {
      return { ok: false, text: errorMessage(e) };
    }
  }, [scoring, testTarget, testActual]);

  const naDefault = objectiveNotApplicableScore({
    bonus,
    scoring: { ...scoring, allowNotApplicable: true, notApplicableScore: undefined },
  });
  const models = formulaModelsFor(scoring.kind);
  // 当前公式与某个公式模型的起始公式一致时，下拉框显示该模型；否则视为自定义公式
  const selectedModelId = models.find((m) => m.starterFormula === scoring.formula)?.id ?? '';

  return (
    <div className="md:col-span-12 space-y-2">
      <div className="text-[11px] text-slate-500">
        客观项：业务管理员在开评前录入「应完成」「已完成」两个个数，系统算出完成率并按公式给出结果。
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-2">
        <div className="md:col-span-2">
          <label className="block text-[11px] text-slate-500 mb-1">结果</label>
          <select
            disabled={disabled}
            value={scoring.kind}
            onChange={(e) => {
              const kind = e.target.value as 'SCORE' | 'PASS_FAIL';
              const starter = formulaModelsFor(kind)[0]!.starterFormula;
              patch({
                kind,
                formula: starter,
                ...(kind === 'SCORE' ? { maxScore: scoring.maxScore ?? 10 } : {}),
              });
            }}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="PASS_FAIL">通过 / 不通过</option>
            <option value="SCORE">计分</option>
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
                patch({ maxScore: Number(e.target.value) });
              }}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
            />
          </div>
        )}
        <div className={scoring.kind === 'SCORE' ? 'md:col-span-8' : 'md:col-span-10'}>
          <label className="block text-[11px] text-slate-500 mb-1">
            从公式模型开始（会替换下面的公式）
          </label>
          <select
            disabled={disabled}
            value={selectedModelId}
            onChange={(e) => {
              const m = models.find((x) => x.id === e.target.value);
              if (m) patch({ formula: m.starterFormula });
            }}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="">{selectedModelId ? '' : '选择公式模型…（当前为自定义公式）'}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id} title={m.starterFormula}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div>
        <label className="block text-[11px] text-slate-500 mb-1">公式（{VARIABLE_HINT}）</label>
        <textarea
          rows={2}
          disabled={disabled}
          value={scoring.formula}
          onChange={(e) => patch({ formula: e.target.value })}
          spellCheck={false}
          className={`w-full rounded border px-2.5 py-1.5 font-mono text-xs bg-white ${
            check.ok ? 'border-slate-300' : 'border-red-400'
          }`}
        />
        {check.ok ? (
          <div className="text-[11px] text-emerald-700">
            公式检查通过{check.usesCounts === false ? '（注意：公式没有用到任何个数）' : ''}
          </div>
        ) : (
          <div className="text-[11px] text-red-600 space-y-0.5">
            <div>公式有错误：{check.message}</div>
            {check.position !== undefined && (
              <div className="font-mono whitespace-pre">
                {scoring.formula}
                {'\n'}
                {' '.repeat(check.position)}^ 第 {check.position + 1} 个字符
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-2 text-[11px]">
        <span className="text-slate-500 pb-1">试一下：</span>
        <label className="text-slate-500">
          应完成
          <input
            type="number"
            min={1}
            step={1}
            value={testTarget}
            onChange={(e) => setTestTarget(e.target.value)}
            className="ml-1 w-20 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono"
          />
        </label>
        <label className="text-slate-500">
          已完成
          <input
            type="number"
            min={0}
            step={1}
            value={testActual}
            onChange={(e) => setTestActual(e.target.value)}
            className="ml-1 w-20 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono"
          />
        </label>
        {quickTest && (
          <span
            className={`pb-0.5 ${quickTest.ok ? 'text-slate-800 font-medium' : 'text-red-600'}`}
          >
            {quickTest.text}
          </span>
        )}
      </div>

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
    </div>
  );
}
