import { useState } from 'react';
import { Lock, Plus, Trash2 } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';
import type { BatchOption, ProjectOption } from './review-types.ts';

export function Banner({ banner }: { banner: { type: 'ok' | 'err'; text: string } | null }) {
  if (!banner) return null;
  return (
    <div
      className={`p-3 rounded-lg border text-xs ${
        banner.type === 'ok'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : 'border-red-200 bg-red-50 text-red-700'
      }`}
    >
      {banner.text}
    </div>
  );
}

/** 按批次筛选、勾选项目。批次只是项目的一个属性，这里只是筛选。 */
export function ProjectPicker({
  projects,
  batches,
  selected,
  locked,
  onChange,
}: {
  projects: ProjectOption[];
  batches: BatchOption[];
  selected: Set<string>;
  locked: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [batchName, setBatchName] = useState('');
  const shown = batchName ? projects.filter((p) => p.batchName === batchName) : projects;
  const toggle = (id: string) => {
    if (locked.has(id)) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };
  const selectShown = () => onChange(new Set([...selected, ...shown.map((p) => p.id)]));
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <select
          value={batchName}
          onChange={(e) => setBatchName(e.target.value)}
          className="rounded-md border border-slate-300 px-2 py-1 text-xs"
        >
          <option value="">全部批次</option>
          {batches.map((b) => (
            <option key={b.id} value={b.name}>
              {b.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={selectShown}
          className="px-2.5 py-1 rounded-md border border-slate-300 text-[11px] text-slate-700 hover:bg-slate-50"
        >
          全选当前列表
        </button>
        <span className="text-[11px] text-slate-500">已选 {selected.size} 个项目</span>
      </div>
      <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100">
        {shown.length === 0 ? (
          <div className="p-3 text-[11px] text-slate-400">没有符合条件的项目</div>
        ) : (
          shown.map((p) => (
            <label
              key={p.id}
              className={`flex items-center gap-2 px-3 py-1.5 text-xs ${
                locked.has(p.id) ? 'text-slate-400' : 'cursor-pointer hover:bg-slate-50'
              }`}
            >
              <input
                type="checkbox"
                checked={selected.has(p.id)}
                disabled={locked.has(p.id)}
                onChange={() => toggle(p.id)}
              />
              <span className="font-mono text-slate-500">{p.projectCode}</span>
              <span className="text-slate-800">{p.name}</span>
              {p.batchName && <span className="text-slate-400">· {p.batchName}</span>}
              {locked.has(p.id) && <Lock className="w-3 h-3" />}
            </label>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * 材料清单：线下材料也要登记在清单里；只有线上材料填链接。
 * 线上材料的存储与预览保留在设计中，暂不实现。
 */
export function MaterialListEditor({
  materials,
  disabled,
  onChange,
}: {
  materials: MaterialRef[];
  disabled: boolean;
  onChange: (next: MaterialRef[]) => void;
}) {
  const patch = (idx: number, p: Partial<MaterialRef>) =>
    onChange(materials.map((m, i) => (i === idx ? { ...m, ...p } : m)));
  return (
    <div className="space-y-2">
      {materials.length === 0 && (
        <div className="text-[11px] text-slate-400">还没有登记通用材料</div>
      )}
      {materials.map((m, idx) => (
        <div key={m.id} className="flex flex-wrap items-center gap-2 text-xs">
          <input
            disabled={disabled}
            value={m.title}
            onChange={(e) => patch(idx, { title: e.target.value })}
            placeholder="材料名称"
            className="flex-1 min-w-40 rounded-md border border-slate-300 px-2 py-1"
          />
          <input
            disabled={disabled}
            value={m.versionTag ?? ''}
            onChange={(e) => patch(idx, { versionTag: e.target.value })}
            placeholder="版本"
            className="w-20 rounded-md border border-slate-300 px-2 py-1 font-mono"
          />
          <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
            <input
              type="checkbox"
              disabled={disabled}
              checked={m.isOnline}
              onChange={(e) => patch(idx, { isOnline: e.target.checked })}
            />
            线上
          </label>
          {m.isOnline ? (
            <input
              disabled={disabled}
              value={m.onlineUrl ?? ''}
              onChange={(e) => patch(idx, { onlineUrl: e.target.value })}
              placeholder="线上地址 https://..."
              className="flex-1 min-w-48 rounded-md border border-slate-300 px-2 py-1 font-mono"
            />
          ) : (
            <input
              disabled={disabled}
              value={m.description ?? ''}
              onChange={(e) => patch(idx, { description: e.target.value })}
              placeholder="线下获取方式（如会议现场分发）"
              className="flex-1 min-w-48 rounded-md border border-slate-300 px-2 py-1"
            />
          )}
          {!disabled && (
            <button
              type="button"
              onClick={() => onChange(materials.filter((_, i) => i !== idx))}
              className="p-1 text-slate-400 hover:text-red-600"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ))}
      {!disabled && (
        <button
          type="button"
          onClick={() =>
            onChange([
              ...materials,
              { id: `mat_${Date.now()}`, title: '', versionTag: 'v1.0', isOnline: false },
            ])
          }
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 text-[11px] text-slate-700 hover:bg-slate-50"
        >
          <Plus className="w-3 h-3" /> 添加材料
        </button>
      )}
    </div>
  );
}

export const cleanMaterials = (materials: MaterialRef[]): MaterialRef[] =>
  materials
    .filter((m) => m.title.trim())
    .map((m) => ({
      ...m,
      title: m.title.trim(),
      onlineUrl: m.isOnline ? m.onlineUrl?.trim() || undefined : undefined,
    }));
