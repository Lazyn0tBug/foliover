import { Trash2 } from 'lucide-react';
import {
  describeItemRule,
  type HybridRubricItemDTO,
  type ScoringMethodDTO,
  type ScoringMethodType,
} from '../../../../packages/rubric-core/src/index.ts';
import { PASS_VOTE_RULE_LABELS, SCORING_METHOD_LABELS } from '../../../lib/labels.ts';
import { ObjectiveItemEditor } from '../ObjectiveItemEditor.tsx';

const METHODS: ScoringMethodType[] = ['EXPERT_SCORE', 'EXPERT_PASS', 'EXPERT_COMMENT', 'OBJECTIVE'];

/** 对单个评估项的修改；由所在维度补上维度序号后交给工作台。 */
export interface ItemEditActions {
  rename: (title: string) => void;
  switchMethod: (method: ScoringMethodType) => void;
  updateScoring: (scoring: ScoringMethodDTO) => void;
  setBonus: (bonus: boolean) => void;
  remove: () => void;
  setSop: (text: string) => void;
}

/** 一个评估项：名称、计分方式、该方式的具体设置与评分口径 SOP。 */
export function ItemEditor({
  item,
  isDraft,
  canRemove,
  scoreStep,
  sopText,
  actions,
}: {
  item: HybridRubricItemDTO;
  isDraft: boolean;
  canRemove: boolean;
  scoreStep: number;
  sopText: string;
  actions: ItemEditActions;
}) {
  return (
    <div className="p-4 space-y-3 text-xs">
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
        <div className="md:col-span-5">
          <label className="block text-[11px] text-slate-500 mb-1">条目名称</label>
          <input
            type="text"
            disabled={!isDraft}
            value={item.title}
            onChange={(e) => actions.rename(e.target.value)}
            className="w-full rounded border border-slate-300 px-2.5 py-1.5"
          />
        </div>

        <div className="md:col-span-3">
          <label className="block text-[11px] text-slate-500 mb-1">计分方式</label>
          <select
            disabled={!isDraft}
            value={item.scoring.method}
            onChange={(e) => actions.switchMethod(e.target.value as ScoringMethodType)}
            className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
          >
            {METHODS.map((m) => (
              <option key={m} value={m}>
                {SCORING_METHOD_LABELS[m]}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3 text-[11px] text-slate-500 pb-1.5">
          {describeItemRule(item)}
        </div>

        <div className="md:col-span-1 flex justify-end">
          {isDraft && (
            <button
              type="button"
              disabled={!canRemove}
              onClick={actions.remove}
              className="p-1.5 rounded border border-slate-200 text-red-600 hover:bg-red-50 disabled:opacity-40"
              title="删除条目"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 计分方式的具体设置 */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center bg-slate-50/70 rounded-md p-2.5 border border-slate-100">
        <ScoringSettings item={item} isDraft={isDraft} scoreStep={scoreStep} actions={actions} />
      </div>

      {/* SOP Editor */}
      <div>
        <label className="block text-[11px] text-slate-500 mb-1">
          评分口径说明 SOP（锚点 <span className="font-mono">{item.sopAnchor}</span>）
        </label>
        <textarea
          rows={2}
          disabled={!isDraft}
          value={sopText}
          onChange={(e) => actions.setSop(e.target.value)}
          placeholder="填写专家评阅时的参考标准与扣分/否决依据..."
          className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
        />
      </div>
    </div>
  );
}

function ScoringSettings({
  item,
  isDraft,
  scoreStep,
  actions,
}: {
  item: HybridRubricItemDTO;
  isDraft: boolean;
  scoreStep: number;
  actions: ItemEditActions;
}) {
  const sc = item.scoring;
  switch (sc.method) {
    case 'EXPERT_SCORE':
      return (
        <>
          <div className="md:col-span-3">
            <label className="block text-[11px] text-slate-500 mb-1">满分</label>
            <input
              type="number"
              min={scoreStep}
              step={scoreStep}
              disabled={!isDraft}
              value={sc.maxScore}
              onChange={(e) => actions.updateScoring({ ...sc, maxScore: Number(e.target.value) })}
              className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono tabular-nums"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] text-slate-500 mb-1">低于满分多少须写说明</label>
            <select
              disabled={!isDraft}
              value={sc.requireCommentBelowRatio ?? 0.8}
              onChange={(e) =>
                actions.updateScoring({ ...sc, requireCommentBelowRatio: Number(e.target.value) })
              }
              className="w-full rounded border border-slate-300 bg-white px-2 py-1"
            >
              <option value={0}>不要求</option>
              <option value={0.6}>&lt; 60%</option>
              <option value={0.7}>&lt; 70%</option>
              <option value={0.8}>&lt; 80%</option>
              <option value={0.9}>&lt; 90%</option>
              <option value={1}>&lt; 100%</option>
            </select>
          </div>
          <div className="md:col-span-6 pt-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-violet-700 font-medium">
              <input
                type="checkbox"
                disabled={!isDraft}
                checked={Boolean(item.bonus)}
                onChange={(e) => actions.setBonus(e.target.checked)}
              />
              <span>加分项（类似附加题：满分不计入总满分，总分可超过总满分）</span>
            </label>
          </div>
        </>
      );
    case 'EXPERT_PASS':
      return (
        <>
          <div className="md:col-span-3">
            <label className="block text-[11px] text-slate-500 mb-1">多位专家如何判定</label>
            <select
              disabled={!isDraft}
              value={sc.voteRule}
              onChange={(e) =>
                actions.updateScoring({
                  ...sc,
                  voteRule: e.target.value as 'UNANIMOUS' | 'MAJORITY',
                })
              }
              className="w-full rounded border border-slate-300 bg-white px-2 py-1"
            >
              {(['UNANIMOUS', 'MAJORITY'] as const).map((v) => (
                <option key={v} value={v}>
                  {PASS_VOTE_RULE_LABELS[v]}
                </option>
              ))}
            </select>
          </div>
          {sc.voteRule === 'MAJORITY' && (
            <div className="md:col-span-3">
              <label className="block text-[11px] text-slate-500 mb-1">通过票占比至少</label>
              <select
                disabled={!isDraft}
                value={sc.majorityRatio ?? 0.5001}
                onChange={(e) =>
                  actions.updateScoring({ ...sc, majorityRatio: Number(e.target.value) })
                }
                className="w-full rounded border border-slate-300 bg-white px-2 py-1"
              >
                <option value={0.5001}>过半</option>
                <option value={0.6667}>三分之二</option>
                <option value={0.75}>四分之三</option>
              </select>
            </div>
          )}
          <div className="md:col-span-6 pt-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                disabled={!isDraft}
                checked={sc.requireCommentWhenFailed !== false}
                onChange={(e) =>
                  actions.updateScoring({ ...sc, requireCommentWhenFailed: e.target.checked })
                }
              />
              <span>判不通过时须写说明</span>
            </label>
          </div>
        </>
      );
    case 'EXPERT_COMMENT':
      return (
        <div className="md:col-span-12 text-slate-600">
          专家必须填写意见；不计分，也不影响通过与否。
        </div>
      );
    case 'OBJECTIVE':
      return (
        <ObjectiveItemEditor
          scoring={sc}
          bonus={item.bonus === true}
          disabled={!isDraft}
          onChange={(next) => actions.updateScoring(next)}
        />
      );
  }
}
