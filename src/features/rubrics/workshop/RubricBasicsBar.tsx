import type { HybridRubricSchemaDTO } from '../../../../packages/rubric-core/src/index.ts';

/** 结构页顶部：体系名称、打分步长、及格线、是否必须写总体评语。 */
export function RubricBasicsBar({
  name,
  onNameChange,
  schemaJson,
  onSchemaChange,
  isDraft,
  nameEditable,
  maxScoreSum,
  hasScoreItems,
}: {
  name: string;
  onNameChange: (name: string) => void;
  /** 名称属于评分模型，评审里只读 */
  nameEditable: boolean;
  schemaJson: HybridRubricSchemaDTO;
  onSchemaChange: (schema: HybridRubricSchemaDTO) => void;
  isDraft: boolean;
  maxScoreSum: number;
  hasScoreItems: boolean;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end text-xs">
      <div className="sm:col-span-4">
        <label className="block text-[11px] font-medium text-slate-600 mb-1">体系名称</label>
        <input
          type="text"
          disabled={!nameEditable}
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          className="w-full rounded border border-slate-300 px-2.5 py-1.5"
        />
      </div>
      <div className="sm:col-span-4 text-[11px] text-slate-600 leading-relaxed">
        总分 = 各计分项得分直接相加（主观项取专家打分的平均），不设权重、不折算；
        加分项的满分不计入总满分。任一通过项不通过，本次评审即不通过。
      </div>
      <div className="sm:col-span-2">
        <label className="block text-[11px] font-medium text-slate-600 mb-1">打分步长</label>
        <select
          disabled={!isDraft}
          value={schemaJson.scoreStep}
          onChange={(e) => onSchemaChange({ ...schemaJson, scoreStep: Number(e.target.value) })}
          className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
        >
          <option value={0.5}>0.5</option>
          <option value={1}>1.0</option>
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="block text-[11px] font-medium text-slate-600 mb-1">
          及格线（总满分 {maxScoreSum}）
        </label>
        <input
          type="number"
          disabled={!isDraft || !hasScoreItems}
          placeholder={hasScoreItems ? '不设' : '无计分项'}
          value={schemaJson.verdictRule.passScore ?? ''}
          onChange={(e) =>
            onSchemaChange({
              ...schemaJson,
              verdictRule: {
                ...schemaJson.verdictRule,
                passScore: e.target.value === '' ? undefined : Number(e.target.value),
              },
            })
          }
          className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums disabled:bg-slate-50"
        />
      </div>

      <div className="sm:col-span-12 flex flex-wrap items-center gap-5 pt-1 text-slate-700">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            disabled={!isDraft}
            checked={schemaJson.requireOverallComment}
            onChange={(e) =>
              onSchemaChange({ ...schemaJson, requireOverallComment: e.target.checked })
            }
          />
          <span>提交时须填写总体评语</span>
        </label>
      </div>
    </div>
  );
}
