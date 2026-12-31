import { useState } from 'react';
import type { MetaTaskTemplate } from '../../api/templates.ts';
import {
  META_TASK_ACTOR_LABELS,
  META_TASK_CONDITION_LABELS,
} from '../meta-task-templates/meta-task-form.ts';
import {
  META_TASK_PHASE_LABELS,
  addPreset,
  presetRows,
  type PresetDraft,
} from './task-template-form.ts';

const INPUT = 'w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm';

/**
 * 预设元任务的编辑：按段与次序列出，可改段与次序、去掉，或从启用的元任务中加入
 * （排在该段最后）。任务模板与评审通用流程共用。readOnly 时只列出。
 */
export function PresetMetaTasksEditor({
  presets,
  phased,
  metaTasks,
  onChange,
  readOnly = false,
}: {
  presets: PresetDraft[];
  phased: boolean;
  metaTasks: MetaTaskTemplate[];
  onChange?: (next: PresetDraft[]) => void;
  readOnly?: boolean;
}) {
  const [adding, setAdding] = useState('');
  const rows = presetRows(presets, phased, metaTasks);
  const addable = metaTasks.filter(
    (m) => m.isActive && !presets.some((p) => p.metaTaskCode === m.code),
  );
  const update = (code: string, patch: Partial<PresetDraft>) =>
    onChange?.(presets.map((p) => (p.metaTaskCode === code ? { ...p, ...patch } : p)));

  return (
    <div>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400 mb-2">还没有预设办理步骤</p>
      ) : (
        <table className="w-full text-xs mb-2">
          <tbody className="divide-y divide-slate-100">
            {rows.map((p) => (
              <tr key={p.metaTaskCode}>
                <td className="py-1.5 pr-2">
                  <span className="font-medium text-slate-800">
                    {p.meta?.name ?? p.metaTaskCode}
                  </span>
                  <span className="ml-2 text-slate-400">
                    {p.meta ? META_TASK_ACTOR_LABELS[p.meta.actor] : ''}
                    {p.meta?.condition ? `；${META_TASK_CONDITION_LABELS[p.meta.condition]}时` : ''}
                    {p.meta && !p.meta.isActive ? '（已停用）' : ''}
                  </span>
                </td>
                {phased && (
                  <td className="py-1.5 pr-2 w-24">
                    {readOnly ? (
                      META_TASK_PHASE_LABELS[p.phase]
                    ) : (
                      <select
                        value={p.phase}
                        onChange={(e) =>
                          update(p.metaTaskCode, { phase: e.target.value as PresetDraft['phase'] })
                        }
                        className="w-full rounded border border-slate-300 px-1.5 py-1 bg-white"
                        aria-label="段"
                      >
                        {Object.entries(META_TASK_PHASE_LABELS).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                )}
                <td className="py-1.5 pr-2 w-16">
                  {readOnly ? (
                    p.sortOrder
                  ) : (
                    <input
                      type="number"
                      min={1}
                      max={99}
                      value={p.sortOrder}
                      onChange={(e) => update(p.metaTaskCode, { sortOrder: e.target.value })}
                      className="w-full rounded border border-slate-300 px-1.5 py-1"
                      aria-label="次序"
                    />
                  )}
                </td>
                {!readOnly && (
                  <td className="py-1.5 text-right w-12">
                    <button
                      type="button"
                      onClick={() =>
                        onChange?.(presets.filter((x) => x.metaTaskCode !== p.metaTaskCode))
                      }
                      className="text-xs text-red-600 hover:text-red-700"
                    >
                      去掉
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!readOnly && (
        <div className="flex gap-2">
          <select
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            className={`${INPUT} bg-white`}
            aria-label="加入办理步骤"
          >
            <option value="">选择要加入的办理步骤</option>
            {addable.map((m) => (
              <option key={m.code} value={m.code}>
                {m.name}（{META_TASK_ACTOR_LABELS[m.actor]}）
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!adding}
            onClick={() => {
              onChange?.(addPreset(presets, adding, 'PREPARE', phased));
              setAdding('');
            }}
            className="shrink-0 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            加入
          </button>
        </div>
      )}
    </div>
  );
}
