import { useState } from 'react';
import { updateMaterialList, type ProjectSetMaterialList } from '../../api/project-tasks.ts';
import type { MaterialKind } from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import { MATERIAL_SUBMITTER_LABELS, moveItem } from '../material-catalog/material-form.ts';

const INPUT = 'w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm';
const FIELD = 'w-full rounded border border-slate-300 px-2 py-1 text-xs bg-white';

type Entry = ProjectSetMaterialList['entries'][number];
interface EntryDraft {
  materialKindCode: string;
  submitter: Entry['submitter'];
  required: boolean;
  note: string;
}

/**
 * 修改任务的材料清单：从名录里加入材料，改提交方、是否必需与说明，上移、下移、去掉。
 * 停用的材料不能加入，原有的可以留着，但发布前要去掉。已发布的清单保存后立即生效，并通知项目人员。
 */
export function MaterialListModal({
  projectSetId,
  taskId,
  taskName,
  list,
  kinds,
  onClose,
  onSaved,
}: {
  projectSetId: string;
  taskId: string;
  taskName: string;
  list: ProjectSetMaterialList;
  kinds: MaterialKind[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [entries, setEntries] = useState<EntryDraft[]>(
    list.entries.map((e) => ({ ...e, note: e.note ?? '' })),
  );
  const [adding, setAdding] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byCode = new Map(kinds.map((k) => [k.code, k]));
  const update = (i: number, p: Partial<EntryDraft>) =>
    setEntries((list) => list.map((e, j) => (j === i ? { ...e, ...p } : e)));
  const add = () => {
    const kind = byCode.get(adding);
    if (!kind) return;
    setEntries((list) => [
      ...list,
      { materialKindCode: kind.code, submitter: kind.defaultSubmitter, required: true, note: '' },
    ]);
    setAdding('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateMaterialList(projectSetId, taskId, {
        entries: entries.map((x) => ({ ...x, note: x.note.trim() || null })),
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存材料清单失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`材料清单 · ${taskName}`} size="2xl" onClose={onClose} closeDisabled={saving}>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        {list.status === 'PUBLISHED' && (
          <p className="text-xs text-amber-700">
            清单已发布：保存后立即生效，并通知任务里各项目的人员材料要求有变更。
          </p>
        )}
        {entries.length === 0 ? (
          <p className="text-xs text-slate-400">还没有材料</p>
        ) : (
          <table className="w-full text-xs">
            <tbody className="divide-y divide-slate-100">
              {entries.map((e, i) => {
                const kind = byCode.get(e.materialKindCode);
                return (
                  <tr key={i}>
                    <td className="py-1.5 pr-2">
                      <span className="font-medium text-slate-800">
                        {kind?.name ?? e.materialKindCode}
                      </span>
                      {kind && !kind.isActive && (
                        <span className="ml-1 text-red-600">已停用，发布前请去掉</span>
                      )}
                    </td>
                    <td className="py-1.5 pr-2 w-36">
                      <select
                        value={e.submitter}
                        onChange={(ev) =>
                          update(i, { submitter: ev.target.value as Entry['submitter'] })
                        }
                        className={FIELD}
                        aria-label="提交方"
                      >
                        {Object.entries(MATERIAL_SUBMITTER_LABELS).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}提交
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-1.5 pr-2 w-36">
                      <input
                        value={e.note}
                        onChange={(ev) => update(i, { note: ev.target.value })}
                        placeholder="说明（可不填）"
                        maxLength={200}
                        className={FIELD}
                        aria-label="说明"
                      />
                    </td>
                    <td className="py-1.5 pr-2 w-14 whitespace-nowrap">
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={e.required}
                          onChange={(ev) => update(i, { required: ev.target.checked })}
                        />
                        必需
                      </label>
                    </td>
                    <td className="py-1.5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => setEntries((l) => moveItem(l, i, -1))}
                        disabled={i === 0}
                        className="text-xs text-slate-600 disabled:opacity-30"
                      >
                        上移
                      </button>
                      <button
                        type="button"
                        onClick={() => setEntries((l) => moveItem(l, i, 1))}
                        disabled={i === entries.length - 1}
                        className="text-xs text-slate-600 disabled:opacity-30"
                      >
                        下移
                      </button>
                      <button
                        type="button"
                        onClick={() => setEntries((l) => l.filter((_, j) => j !== i))}
                        className="text-xs text-red-600 hover:text-red-700"
                      >
                        去掉
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="flex gap-2">
          <select
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            className={`${INPUT} bg-white`}
            aria-label="加入材料"
          >
            <option value="">从材料名录加入…</option>
            {kinds
              .filter((k) => k.isActive)
              .map((k) => (
                <option key={k.code} value={k.code}>
                  {k.name}
                </option>
              ))}
          </select>
          <button
            type="button"
            onClick={add}
            disabled={!adding}
            className="shrink-0 px-3 py-1.5 rounded-md border border-slate-300 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            加入
          </button>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-3 py-1.5 rounded-md border border-slate-300 text-sm text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-3 py-1.5 rounded-md bg-blue-600 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
