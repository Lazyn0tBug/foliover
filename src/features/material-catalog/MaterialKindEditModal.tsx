import { useState } from 'react';
import { createMaterialKind, updateMaterialKind, type MaterialKind } from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import {
  MATERIAL_SUBMITTER_LABELS,
  MATERIAL_TASK_KINDS,
  META_TASK_CONDITION_LABELS,
  STAGES,
  TASK_KIND_LABELS,
  emptyKindDraft,
  kindBody,
  kindDraftOf,
  toggle,
  type MaterialKindDraft,
} from './material-form.ts';

const LABEL = 'block text-xs font-medium text-slate-700 mb-1';
const INPUT = 'w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm';

/** 新增或修改名录里的一种材料。编码建立后不改。 */
export function MaterialKindEditModal({
  kind,
  nextSort,
  onClose,
  onSaved,
}: {
  /** null 为新增 */
  kind: MaterialKind | null;
  nextSort: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<MaterialKindDraft>(
    kind ? kindDraftOf(kind) : emptyKindDraft(nextSort),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<MaterialKindDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body = kindBody(draft);
      if (kind) await updateMaterialKind(kind.code, body);
      else await createMaterialKind({ code: draft.code.trim().toUpperCase(), ...body });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存材料失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={kind ? '修改材料' : '新增材料'}
      size="lg"
      onClose={onClose}
      closeDisabled={saving}
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>编码</label>
            {kind ? (
              <div className="font-mono text-sm text-slate-500">{kind.code}</div>
            ) : (
              <input
                value={draft.code}
                onChange={(e) => set({ code: e.target.value.toUpperCase() })}
                placeholder="如 TEST_PLAN"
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
              onChange={(e) => set({ name: e.target.value })}
              maxLength={40}
              className={INPUT}
              required
            />
          </div>
          <div>
            <label className={LABEL}>标签（顿号分开）</label>
            <input
              value={draft.tagsText}
              onChange={(e) => set({ tagsText: e.target.value })}
              placeholder="如 系统设计、交付"
              className={INPUT}
            />
          </div>
          <div>
            <label className={LABEL}>默认提交方</label>
            <select
              value={draft.defaultSubmitter}
              onChange={(e) =>
                set({ defaultSubmitter: e.target.value as MaterialKindDraft['defaultSubmitter'] })
              }
              className={`${INPUT} bg-white`}
            >
              {Object.entries(MATERIAL_SUBMITTER_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={LABEL}>适用建议·环节（不勾即不限，只作提示）</label>
          <div className="flex flex-wrap gap-3 text-sm">
            {STAGES.map((s) => (
              <label key={s.stageCode} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.suggestedStages.includes(s.stageCode)}
                  onChange={(e) =>
                    set({
                      suggestedStages: toggle(draft.suggestedStages, s.stageCode, e.target.checked),
                    })
                  }
                />
                {s.name}
              </label>
            ))}
          </div>
        </div>
        <div>
          <label className={LABEL}>适用建议·任务种类（不勾即不限，只作提示）</label>
          <div className="flex flex-wrap gap-3 text-sm">
            {MATERIAL_TASK_KINDS.map((t) => (
              <label key={t} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={draft.suggestedTaskKinds.includes(t)}
                  onChange={(e) =>
                    set({
                      suggestedTaskKinds: toggle(draft.suggestedTaskKinds, t, e.target.checked),
                    })
                  }
                />
                {TASK_KIND_LABELS[t]}
              </label>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>适用条件</label>
            <select
              value={draft.condition}
              onChange={(e) => set({ condition: e.target.value as MaterialKindDraft['condition'] })}
              className={`${INPUT} bg-white`}
            >
              <option value="">总是适用</option>
              {Object.entries(META_TASK_CONDITION_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}时
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL}>次序</label>
            <input
              type="number"
              min={1}
              max={999}
              value={draft.sortOrder}
              onChange={(e) => set({ sortOrder: e.target.value })}
              className={INPUT}
            />
          </div>
        </div>
        <div>
          <label className={LABEL}>说明</label>
          <input
            value={draft.note}
            onChange={(e) => set({ note: e.target.value })}
            maxLength={200}
            className={INPUT}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.isActive}
            onChange={(e) => set({ isActive: e.target.checked })}
          />
          启用
        </label>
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
