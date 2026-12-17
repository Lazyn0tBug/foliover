import { useState } from 'react';
import { Plus, Save, Trash2, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { errorMessage } from '../../../packages/domain/src/common/errors.ts';

export interface BatchItem {
  id: string;
  batchCode: string;
  name: string;
  description: string | null;
  sortOrder: number;
  projectCount: number;
}

/**
 * v6：在项目列表里维护批次（业务管理员）。
 * 批次只是项目的属性：可新建、改名；没有项目的批次可以删除。
 */
export function BatchManageModal({
  batches,
  onClose,
  onChanged,
}: {
  batches: BatchItem[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [names, setNames] = useState<Record<string, string>>(
    Object.fromEntries(batches.map((b) => [b.id, b.name])),
  );
  const [form, setForm] = useState({ batchCode: '', name: '' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const run = async (id: string, fn: () => Promise<unknown>, okText: string) => {
    setBusyId(id);
    setBanner(null);
    try {
      await fn();
      setBanner({ type: 'ok', text: okText });
      await onChanged();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '操作失败') });
    } finally {
      setBusyId(null);
    }
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    void run(
      'new',
      async () => {
        const created = await apiFetch<BatchItem>('/batches', {
          method: 'POST',
          body: JSON.stringify({ batchCode: form.batchCode.trim(), name: form.name.trim() }),
        });
        setNames((prev) => ({ ...prev, [created.id]: created.name }));
        setForm({ batchCode: '', name: '' });
      },
      '项目批次已创建。',
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">管理项目批次</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-500">
          批次是项目的属性，用于筛选和统计。在项目列表里勾选项目即可设置批次；没有项目的批次可以删除。
        </p>

        {banner && (
          <div
            className={`p-3 rounded-lg border text-xs ${
              banner.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {banner.text}
          </div>
        )}

        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {batches.length === 0 && (
            <li className="py-6 text-center text-xs text-slate-400">还没有项目批次</li>
          )}
          {batches.map((b) => (
            <li key={b.id} className="flex items-center gap-2 px-3 py-2">
              <span className="font-mono text-[11px] text-slate-400 w-20 truncate">
                {b.batchCode}
              </span>
              <input
                type="text"
                value={names[b.id] ?? b.name}
                onChange={(e) => setNames((prev) => ({ ...prev, [b.id]: e.target.value }))}
                className="flex-1 rounded-md border border-slate-300 px-2 py-1 text-sm"
              />
              <span className="text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                {b.projectCount} 个项目
              </span>
              <button
                type="button"
                title="保存名称"
                disabled={busyId !== null || (names[b.id] ?? b.name).trim() === b.name}
                onClick={() =>
                  void run(
                    b.id,
                    () =>
                      apiFetch(`/batches/${b.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ name: (names[b.id] ?? b.name).trim() }),
                      }),
                    '批次名称已保存。',
                  )
                }
                className="p-1.5 rounded text-slate-500 hover:text-blue-600 disabled:opacity-40"
              >
                <Save className="w-4 h-4" />
              </button>
              <button
                type="button"
                title={b.projectCount > 0 ? '批次下还有项目，不能删除' : '删除批次'}
                disabled={busyId !== null || b.projectCount > 0}
                onClick={() =>
                  void run(
                    b.id,
                    () => apiFetch(`/batches/${b.id}`, { method: 'DELETE' }),
                    '批次已删除。',
                  )
                }
                className="p-1.5 rounded text-slate-500 hover:text-red-600 disabled:opacity-40"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ul>

        <form onSubmit={create} className="flex items-end gap-2">
          <div className="w-28">
            <label className="block text-xs font-medium text-slate-700 mb-1">批次编码</label>
            <input
              type="text"
              required
              value={form.batchCode}
              onChange={(e) => setForm((f) => ({ ...f, batchCode: e.target.value }))}
              placeholder="B2026_02"
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm font-mono"
            />
          </div>
          <div className="flex-1">
            <label className="block text-xs font-medium text-slate-700 mb-1">批次名称</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="例如：26 年第二批"
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={busyId !== null}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <Plus className="w-4 h-4" />
            新建
          </button>
        </form>
      </div>
    </div>
  );
}
