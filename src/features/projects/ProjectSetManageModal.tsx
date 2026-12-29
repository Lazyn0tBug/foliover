import { useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import {
  createProjectSet,
  deleteProjectSet,
  updateProjectSet,
  type ProjectSet,
} from '../../api/catalog.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';

export type ProjectSetItem = ProjectSet;

/**
 * 在项目列表里维护项目集（业务管理员）：可新建、改名，从这里打开任务树；
 * 建立时按当前模板复制任务树；没有项目的项目集可以删除。
 */
export function ProjectSetManageModal({
  projectSets,
  onOpenTasks,
  onClose,
  onChanged,
}: {
  projectSets: ProjectSetItem[];
  onOpenTasks: (projectSetId: string) => void;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [names, setNames] = useState<Record<string, string>>(
    Object.fromEntries(projectSets.map((b) => [b.id, b.name])),
  );
  const [form, setForm] = useState({ code: '', name: '' });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<Feedback | null>(null);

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
        const created = await createProjectSet({
          code: form.code.trim(),
          name: form.name.trim(),
        });
        setNames((prev) => ({ ...prev, [created.id]: created.name }));
        setForm({ code: '', name: '' });
      },
      '项目集已创建。',
    );
  };

  return (
    <Modal title="管理项目集" size="lg" onClose={onClose}>
      <p className="text-xs text-slate-500">
        项目集是项目的属性，用于筛选和统计。在项目列表里勾选项目即可设置项目集；没有项目的项目集可以删除。
      </p>

      <FeedbackNotice feedback={banner} />

      <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
        {projectSets.length === 0 && (
          <li className="py-6 text-center text-xs text-slate-400">还没有项目集</li>
        )}
        {projectSets.map((b) => (
          <li key={b.id} className="flex items-center gap-2 px-3 py-2">
            <span className="font-mono text-[11px] text-slate-400 w-20 truncate">{b.code}</span>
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
              onClick={() => onOpenTasks(b.id)}
              className="px-2 py-1 rounded text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
            >
              任务树
            </button>
            <button
              type="button"
              title="保存名称"
              disabled={busyId !== null || (names[b.id] ?? b.name).trim() === b.name}
              onClick={() =>
                void run(
                  b.id,
                  () => updateProjectSet(b.id, { name: (names[b.id] ?? b.name).trim() }),
                  '项目集名称已保存。',
                )
              }
              className="p-1.5 rounded text-slate-500 hover:text-blue-600 disabled:opacity-40"
            >
              <Save className="w-4 h-4" />
            </button>
            <button
              type="button"
              title={b.projectCount > 0 ? '项目集下还有项目，不能删除' : '删除项目集'}
              disabled={busyId !== null || b.projectCount > 0}
              onClick={() => void run(b.id, () => deleteProjectSet(b.id), '项目集已删除。')}
              className="p-1.5 rounded text-slate-500 hover:text-red-600 disabled:opacity-40"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={create} className="flex items-end gap-2">
        <div className="w-28">
          <label className="block text-xs font-medium text-slate-700 mb-1">项目集编码</label>
          <input
            type="text"
            required
            value={form.code}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
            placeholder="B2026_02"
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm font-mono"
          />
        </div>
        <div className="flex-1">
          <label className="block text-xs font-medium text-slate-700 mb-1">项目集名称</label>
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
    </Modal>
  );
}
