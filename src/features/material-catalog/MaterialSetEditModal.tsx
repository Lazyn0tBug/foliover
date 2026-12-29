import { useState } from 'react';
import {
  createMaterialSet,
  updateMaterialSet,
  type MaterialKind,
  type MaterialSet,
} from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import {
  MATERIAL_SUBMITTER_LABELS,
  emptySetDraft,
  moveItem,
  setBody,
  setDraftOf,
  suggestionText,
  type MaterialSetDraft,
  type MaterialSetEntryDraft,
} from './material-form.ts';

const LABEL = 'block text-xs font-medium text-slate-700 mb-1';
const INPUT = 'w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm';
const FIELD = 'w-full rounded border border-slate-300 px-2 py-1 text-xs bg-white';

/**
 * 新增或修改材料集：从名录里加入材料，可以改是否必需与说明，上移、下移、去掉；
 * 名录项旁边列出标签与适用建议，供挑选时参考。
 */
export function MaterialSetEditModal({
  set: current,
  kinds,
  nextSort,
  onClose,
  onSaved,
}: {
  /** null 为新增 */
  set: MaterialSet | null;
  kinds: MaterialKind[];
  nextSort: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<MaterialSetDraft>(
    current ? setDraftOf(current) : emptySetDraft(nextSort),
  );
  const [adding, setAdding] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Partial<MaterialSetDraft>) => setDraft((d) => ({ ...d, ...p }));
  const byCode = new Map(kinds.map((k) => [k.code, k]));
  const addable = kinds.filter((k) => k.isActive);
  const updateEntry = (index: number, p: Partial<MaterialSetEntryDraft>) =>
    patch({ entries: draft.entries.map((e, i) => (i === index ? { ...e, ...p } : e)) });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body = setBody(draft);
      if (current) await updateMaterialSet(current.code, body);
      else await createMaterialSet({ code: draft.code.trim().toUpperCase(), ...body });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存材料集失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={current ? '修改材料集' : '新增材料集'}
      size="lg"
      onClose={onClose}
      closeDisabled={saving}
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>编码</label>
            {current ? (
              <div className="font-mono text-sm text-slate-500">{current.code}</div>
            ) : (
              <input
                value={draft.code}
                onChange={(e) => patch({ code: e.target.value.toUpperCase() })}
                placeholder="如 SECURITY_REVIEW_SET"
                maxLength={40}
                className={`${INPUT} font-mono`}
                required
              />
            )}
          </div>
          <div>
            <label className={LABEL}>名称</label>
            <input
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
              maxLength={40}
              className={INPUT}
              required
            />
          </div>
        </div>
        <div>
          <label className={LABEL}>说明</label>
          <input
            value={draft.description}
            onChange={(e) => patch({ description: e.target.value })}
            maxLength={200}
            className={INPUT}
          />
        </div>

        <div>
          <label className={LABEL}>材料</label>
          {draft.entries.length === 0 ? (
            <p className="text-xs text-slate-400 mb-2">还没有材料</p>
          ) : (
            <table className="w-full text-xs mb-2">
              <tbody className="divide-y divide-slate-100">
                {draft.entries.map((e, i) => {
                  const kind = byCode.get(e.materialKindCode);
                  return (
                    <tr key={i}>
                      <td className="py-1.5 pr-2">
                        <div className="font-medium text-slate-800">
                          {kind?.name ?? e.materialKindCode}
                          {kind && !kind.isActive ? '（已停用）' : ''}
                        </div>
                        {kind && (
                          <div className="text-slate-400">
                            {MATERIAL_SUBMITTER_LABELS[kind.defaultSubmitter]}提交；
                            {kind.tags.length > 0 ? `标签 ${kind.tags.join('、')}；` : ''}
                            建议用于 {suggestionText(kind)}
                          </div>
                        )}
                      </td>
                      <td className="py-1.5 pr-2 w-40">
                        <input
                          value={e.note}
                          onChange={(ev) => updateEntry(i, { note: ev.target.value })}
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
                            onChange={(ev) => updateEntry(i, { required: ev.target.checked })}
                          />
                          必需
                        </label>
                      </td>
                      <td className="py-1.5 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => patch({ entries: moveItem(draft.entries, i, -1) })}
                          disabled={i === 0}
                          className="text-xs text-slate-600 disabled:opacity-30"
                        >
                          上移
                        </button>
                        <button
                          type="button"
                          onClick={() => patch({ entries: moveItem(draft.entries, i, 1) })}
                          disabled={i === draft.entries.length - 1}
                          className="text-xs text-slate-600 disabled:opacity-30"
                        >
                          下移
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            patch({ entries: draft.entries.filter((_, j) => j !== i) })
                          }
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
              <option value="">从名录里选择要加入的材料</option>
              {addable.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.name}（{k.tags.join('、') || '无标签'}；建议用于 {suggestionText(k)}）
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!adding}
              onClick={() => {
                patch({
                  entries: [
                    ...draft.entries,
                    { materialKindCode: adding, required: true, note: '' },
                  ],
                });
                setAdding('');
              }}
              className="shrink-0 px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              加入
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>次序</label>
            <input
              type="number"
              min={1}
              max={999}
              value={draft.sortOrder}
              onChange={(e) => patch({ sortOrder: e.target.value })}
              className={INPUT}
            />
          </div>
          <label className="flex items-center gap-2 text-sm pt-5">
            <input
              type="checkbox"
              checked={draft.isActive}
              onChange={(e) => patch({ isActive: e.target.checked })}
            />
            启用
          </label>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
