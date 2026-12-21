import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import type {
  HybridRubricDimensionDTO,
  HybridRubricItemDTO,
  ScoringMethodDTO,
  ScoringMethodType,
} from '../../../../packages/rubric-core/src/index.ts';
import { ItemEditor } from './ItemEditor.tsx';

/** 结构编辑的全部操作，以维度序号、评估项序号定位；由工作台实现。 */
export interface SchemaEditActions {
  renameDimension: (dimIdx: number, title: string) => void;
  moveDimension: (dimIdx: number, dir: -1 | 1) => void;
  removeDimension: (dimIdx: number) => void;
  addItem: (dimIdx: number, method: ScoringMethodType, bonus?: boolean) => void;
  patchItem: (dimIdx: number, itemIdx: number, patch: Partial<HybridRubricItemDTO>) => void;
  switchScoringMethod: (dimIdx: number, itemIdx: number, method: ScoringMethodType) => void;
  updateScoring: (dimIdx: number, itemIdx: number, scoring: ScoringMethodDTO) => void;
  setItemBonus: (dimIdx: number, itemIdx: number, bonus: boolean) => void;
  removeItem: (dimIdx: number, itemIdx: number) => void;
  setSop: (anchor: string, text: string) => void;
}

const ADD_ITEM_BUTTONS: Array<{
  label: string;
  method: ScoringMethodType;
  bonus?: boolean;
  tone: string;
}> = [
  { label: '+ 主观计分项', method: 'EXPERT_SCORE', tone: 'text-blue-700' },
  { label: '+ 主观通过项', method: 'EXPERT_PASS', tone: 'text-amber-700' },
  { label: '+ 主观意见项', method: 'EXPERT_COMMENT', tone: 'text-slate-700' },
  { label: '+ 客观比较项', method: 'OBJECTIVE', tone: 'text-emerald-700' },
  { label: '+ 加分项', method: 'EXPERT_SCORE', bonus: true, tone: 'text-violet-700' },
];

/** 一个评估维度：标题与小计、上下移动与删除、其下的评估项、新增评估项。 */
export function DimensionCard({
  dim,
  dimIdx,
  dimensionCount,
  isDraft,
  scoreStep,
  sopMap,
  actions,
  expanded,
  onToggle,
}: {
  dim: HybridRubricDimensionDTO;
  dimIdx: number;
  dimensionCount: number;
  isDraft: boolean;
  scoreStep: number;
  sopMap: Record<string, string>;
  actions: SchemaEditActions;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="card overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
        style={{
          borderColor: 'var(--color-border)',
          backgroundColor: 'var(--color-surface-alt)',
        }}
      >
        <div className="flex items-center gap-2 flex-1 min-w-0">
          {expanded ? (
            <ChevronDown
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: 'var(--color-text-secondary)' }}
            />
          ) : (
            <ChevronRight
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: 'var(--color-text-secondary)' }}
            />
          )}
          <input
            type="text"
            disabled={!isDraft}
            value={dim.title}
            onChange={(e) => actions.renameDimension(dimIdx, e.target.value)}
            onClick={(e) => e.stopPropagation()}
            className="flex-1 min-w-0 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900"
          />
          {dim.maxScore !== undefined && (
            <span className="text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
              小计 {dim.maxScore} 分
            </span>
          )}
        </div>
        {isDraft && (
          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => actions.moveDimension(dimIdx, -1)}
              className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              title="上移"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => actions.moveDimension(dimIdx, 1)}
              className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              title="下移"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={dimensionCount <= 1}
              onClick={() => actions.removeDimension(dimIdx)}
              className="p-1 rounded border border-slate-200 bg-white text-red-600 hover:bg-red-50 disabled:opacity-40"
              title="删除维度"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </button>

      {expanded && (
        <>
          <div className="divide-y divide-slate-100">
            {dim.items.map((it, itemIdx) => (
              <ItemEditor
                key={it.itemId}
                item={it}
                isDraft={isDraft}
                canRemove={dim.items.length > 1}
                scoreStep={scoreStep}
                sopText={sopMap[it.sopAnchor] ?? ''}
                actions={{
                  rename: (title) => actions.patchItem(dimIdx, itemIdx, { title }),
                  switchMethod: (method) => actions.switchScoringMethod(dimIdx, itemIdx, method),
                  updateScoring: (scoring) => actions.updateScoring(dimIdx, itemIdx, scoring),
                  setBonus: (bonus) => actions.setItemBonus(dimIdx, itemIdx, bonus),
                  remove: () => actions.removeItem(dimIdx, itemIdx),
                  setSop: (text) => actions.setSop(it.sopAnchor, text),
                }}
              />
            ))}
          </div>

          {isDraft && (
            <div className="px-4 py-2.5 bg-slate-50/70 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs">
              <span className="text-slate-500">新增评估项：</span>
              {ADD_ITEM_BUTTONS.map((b) => (
                <button
                  key={b.label}
                  type="button"
                  onClick={() => actions.addItem(dimIdx, b.method, b.bonus)}
                  className={`${b.tone} hover:underline font-medium`}
                >
                  {b.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
