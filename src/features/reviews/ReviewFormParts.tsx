import { Plus, Trash2 } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/research/types.ts';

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
