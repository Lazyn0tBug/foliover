import { useState } from 'react';
import {
  createMetaTaskTemplate,
  updateMetaTaskTemplate,
  type MetaTaskTemplate,
} from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import {
  COMPLETION_MODE_LABELS,
  MATERIAL_ROLE_LABELS,
  META_TASK_ACTOR_LABELS,
  META_TASK_CONDITION_LABELS,
  NOTIFY_AT_LABELS,
  NOTIFY_ROLES,
  materialRolesFor,
  draftOf,
  draftToBody,
  emptyDraft,
  type MetaTaskDraft,
} from './meta-task-form.ts';

const LABEL = 'block text-xs font-medium text-slate-700 mb-1';
const INPUT = 'w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm';

/** 新增或修改元任务。修改只影响之后新建的任务。 */
export function MetaTaskTemplateEditModal({
  metaTask,
  nextSort,
  onClose,
  onSaved,
}: {
  /** 为空即新增 */
  metaTask: MetaTaskTemplate | null;
  nextSort: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<MetaTaskDraft>(
    metaTask ? draftOf(metaTask) : emptyDraft(nextSort),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<MetaTaskDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body = draftToBody(draft);
      if (metaTask) await updateMetaTaskTemplate(metaTask.code, body);
      else await createMetaTaskTemplate({ code: draft.code.trim().toUpperCase(), ...body });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存办理步骤失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={metaTask ? `修改办理步骤 · ${metaTask.code}` : '新增办理步骤'}
      size="lg"
      onClose={onClose}
      closeDisabled={saving}
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          {!metaTask && (
            <div>
              <label className={LABEL}>编码</label>
              <input
                required
                value={draft.code}
                onChange={(e) => set({ code: e.target.value.toUpperCase() })}
                placeholder="例如 SITE_VISIT"
                className={`${INPUT} font-mono`}
              />
            </div>
          )}
          <div className={metaTask ? 'col-span-2' : ''}>
            <label className={LABEL}>名称</label>
            <input
              required
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
              className={INPUT}
            />
          </div>
          <div>
            <label className={LABEL}>执行人员</label>
            <select
              value={draft.actor}
              onChange={(e) => set({ actor: e.target.value as MetaTaskDraft['actor'] })}
              className={`${INPUT} bg-white`}
            >
              {Object.entries(META_TASK_ACTOR_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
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
              required
              value={draft.sortOrder}
              onChange={(e) => set({ sortOrder: e.target.value })}
              className={INPUT}
            />
          </div>
          <div>
            <label className={LABEL}>提供的资料（一行一个）</label>
            <textarea
              rows={3}
              value={draft.providesText}
              onChange={(e) => set({ providesText: e.target.value })}
              className={INPUT}
            />
            <p className="mt-1 text-[11px] text-slate-400">
              由执行人员提供，业务管理员可以代为提供
            </p>
          </div>
          <div>
            <label className={LABEL}>引用的资料（一行一个）</label>
            <textarea
              rows={3}
              value={draft.citesText}
              onChange={(e) => set({ citesText: e.target.value })}
              className={INPUT}
            />
            <p className="mt-1 text-[11px] text-slate-400">前面已经提供的资料，直接使用</p>
          </div>
          <div>
            <label className={LABEL}>适用条件</label>
            <select
              value={draft.condition}
              onChange={(e) => set({ condition: e.target.value as MetaTaskDraft['condition'] })}
              className={`${INPUT} bg-white`}
            >
              <option value="">总是适用</option>
              {Object.entries(META_TASK_CONDITION_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}时
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-400">按评审所选的评审模型与评分模型判断</p>
          </div>
          <div>
            <label className={LABEL}>完成方式</label>
            <select
              value={draft.actor === 'SYSTEM' ? 'SYSTEM' : draft.completionMode}
              disabled={draft.actor === 'SYSTEM'}
              onChange={(e) =>
                set({ completionMode: e.target.value as MetaTaskDraft['completionMode'] })
              }
              className={`${INPUT} bg-white disabled:bg-slate-50`}
            >
              {Object.entries(COMPLETION_MODE_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL}>材料清单</label>
            <select
              value={
                draft.materialRole && materialRolesFor(draft.actor).includes(draft.materialRole)
                  ? draft.materialRole
                  : ''
              }
              disabled={materialRolesFor(draft.actor).length === 0}
              onChange={(e) =>
                set({ materialRole: e.target.value as MetaTaskDraft['materialRole'] })
              }
              className={`${INPUT} bg-white disabled:bg-slate-50`}
            >
              <option value="">无关</option>
              {materialRolesFor(draft.actor).map((r) => (
                <option key={r} value={r}>
                  {MATERIAL_ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-400">
              发布材料清单：办理即发布任务的清单；按材料清单提交：完成时检查本项目必需的材料
            </p>
          </div>
          <div>
            <label className={LABEL}>通知谁</label>
            <div className="flex flex-wrap gap-3 py-1.5">
              {NOTIFY_ROLES.map((r) => (
                <label key={r} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.notifyRoles.includes(r)}
                    onChange={(e) =>
                      set({
                        notifyRoles: e.target.checked
                          ? [...draft.notifyRoles, r]
                          : draft.notifyRoles.filter((x) => x !== r),
                      })
                    }
                  />
                  {META_TASK_ACTOR_LABELS[r]}
                </label>
              ))}
            </div>
            <p className="text-[11px] text-slate-400">执行人员自己总能看到待办，不必勾选</p>
          </div>
          <div>
            <label className={LABEL}>何时通知</label>
            <select
              value={draft.notifyAt}
              disabled={draft.notifyRoles.length === 0}
              onChange={(e) => set({ notifyAt: e.target.value as MetaTaskDraft['notifyAt'] })}
              className={`${INPUT} bg-white disabled:bg-slate-50`}
            >
              {Object.entries(NOTIFY_AT_LABELS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className={LABEL}>说明</label>
            <input
              value={draft.note}
              onChange={(e) => set({ note: e.target.value })}
              placeholder="完成条件与通知的补充"
              className={INPUT}
            />
          </div>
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
