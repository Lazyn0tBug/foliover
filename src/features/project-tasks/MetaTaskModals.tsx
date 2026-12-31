import { useState } from 'react';
import {
  addMetaTask,
  updateMetaTask,
  type ProjectSetMetaTask,
  type ProjectSetTask,
} from '../../api/project-tasks.ts';
import type { MetaTaskTemplate } from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import {
  COMPLETION_MODE_LABELS,
  MATERIAL_ROLE_LABELS,
  META_TASK_ACTOR_LABELS,
  NOTIFY_ROLES,
  NOTIFY_ROLE_LABELS,
  metaTaskBody,
  materialRolesFor,
  metaTaskDraft,
  notifiesAdmins,
  notifiesMembers,
  toggleRole,
  type MetaTaskDraft,
} from './progress-form.ts';
import { Footer, INPUT, LABEL } from './TaskActionModals.tsx';

/** 修改时只提交改动的项：已有完成记录的元任务只能改必要性 */
function changedFields(meta: ProjectSetMetaTask, draft: MetaTaskDraft) {
  const { templateCode: _a, ...before } = metaTaskBody(metaTaskDraft(meta), false);
  const { templateCode: _b, ...after } = metaTaskBody(draft, false);
  return Object.fromEntries(
    Object.entries(after).filter(
      ([k, v]) => JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k]),
    ),
  );
}

const PHASES = [
  ['PREPARE', '准备'],
  ['EXECUTE', '实施'],
  ['CONFIRM', '确认'],
] as const;

/**
 * 增加或修改任务里的元任务：增加时可从元任务模板复制，也可临时写一项；
 * 通知的实际范围在这里设定。
 */
export function MetaTaskModal({
  projectSetId,
  task,
  meta,
  templates,
  admins,
  onClose,
  onSaved,
}: {
  projectSetId: string;
  task: ProjectSetTask;
  meta: ProjectSetMetaTask | null;
  templates: MetaTaskTemplate[];
  admins: Array<{ id: string; displayName: string }>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<MetaTaskDraft>(() => metaTaskDraft(meta ?? undefined));
  const [fromTemplate, setFromTemplate] = useState(!meta);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsPhase = task.taskKind === 'REVIEW' || task.taskKind === 'CHECK';
  const set = <K extends keyof MetaTaskDraft>(k: K, v: MetaTaskDraft[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const copy = !meta && fromTemplate;
      const body = metaTaskBody(draft, copy);
      if (meta) {
        await updateMetaTask(projectSetId, task.id, meta.id, changedFields(meta, draft));
      } else await addMetaTask(projectSetId, task.id, body);
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存办理步骤失败'));
    } finally {
      setSaving(false);
    }
  };

  const usable = templates.filter((t) => t.isActive);
  const showFields = Boolean(meta) || !fromTemplate;
  return (
    <Modal
      title={meta ? `修改办理步骤 · ${meta.name}` : `增加办理步骤 · ${task.name}`}
      size="lg"
      onClose={onClose}
      closeDisabled={saving}
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        {!meta && (
          <div className="flex gap-4 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={fromTemplate} onChange={() => setFromTemplate(true)} />
              从办理步骤模板复制
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={!fromTemplate} onChange={() => setFromTemplate(false)} />
              临时写一项
            </label>
          </div>
        )}
        {!meta && fromTemplate && (
          <div>
            <label className={LABEL}>办理步骤模板</label>
            <select
              required
              value={draft.templateCode}
              onChange={(e) => set('templateCode', e.target.value)}
              className={`${INPUT} bg-white`}
            >
              <option value="">请选择</option>
              {usable.map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name}（{META_TASK_ACTOR_LABELS[t.actor]}）
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-400">
              名称、执行人员、资料与通知照模板复制，之后可以再改。
            </p>
          </div>
        )}
        {showFields && (
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className={LABEL}>名称</label>
              <input
                required
                value={draft.name}
                onChange={(e) => set('name', e.target.value)}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>执行人员</label>
              <select
                value={draft.actor}
                onChange={(e) => set('actor', e.target.value as MetaTaskDraft['actor'])}
                className={`${INPUT} bg-white`}
              >
                {Object.entries(META_TASK_ACTOR_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL}>完成方式</label>
              <select
                value={draft.completionMode}
                onChange={(e) =>
                  set('completionMode', e.target.value as MetaTaskDraft['completionMode'])
                }
                className={`${INPUT} bg-white`}
              >
                {Object.entries(COMPLETION_MODE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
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
                  set('materialRole', e.target.value as MetaTaskDraft['materialRole'])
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
            </div>
            <div className="col-span-2">
              <label className={LABEL}>提供的资料（用顿号分开）</label>
              <input
                value={draft.provides}
                onChange={(e) => set('provides', e.target.value)}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>次序（不填排在最后）</label>
              <input
                type="number"
                min={1}
                max={999}
                value={draft.sortOrder}
                onChange={(e) => set('sortOrder', e.target.value)}
                className={INPUT}
              />
            </div>
          </div>
        )}
        {needsPhase && (
          <div>
            <label className={LABEL}>段</label>
            <select
              required
              value={draft.phase}
              onChange={(e) => set('phase', e.target.value as MetaTaskDraft['phase'])}
              className={`${INPUT} bg-white`}
            >
              <option value="">请选择</option>
              {PHASES.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        )}
        {showFields && (
          <fieldset className="space-y-2 rounded-md border border-slate-200 p-3">
            <legend className="px-1 text-xs font-medium text-slate-600">通知</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {NOTIFY_ROLES.map((r) => (
                <label key={r} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={draft.notifyRoles.includes(r)}
                    onChange={(e) =>
                      set('notifyRoles', toggleRole(draft.notifyRoles, r, e.target.checked))
                    }
                  />
                  {NOTIFY_ROLE_LABELS[r]}
                </label>
              ))}
            </div>
            {draft.notifyRoles.length > 0 && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL}>时机</label>
                  <select
                    value={draft.notifyAt}
                    onChange={(e) => set('notifyAt', e.target.value as MetaTaskDraft['notifyAt'])}
                    className={`${INPUT} bg-white`}
                  >
                    <option value="DONE">完成时</option>
                    <option value="START">可以办理时</option>
                  </select>
                </div>
                {notifiesMembers(draft.notifyRoles) && (
                  <div>
                    <label className={LABEL}>项目人员的范围</label>
                    <select
                      value={draft.notifyMemberScope}
                      onChange={(e) =>
                        set(
                          'notifyMemberScope',
                          e.target.value as MetaTaskDraft['notifyMemberScope'],
                        )
                      }
                      className={`${INPUT} bg-white`}
                    >
                      <option value="ALL">全部成员</option>
                      <option value="OWNER">负责人</option>
                    </select>
                  </div>
                )}
              </div>
            )}
            {notifiesAdmins(draft.notifyRoles) && (
              <div>
                <label className={LABEL}>业务管理员（不选即全部）</label>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {admins.map((a) => (
                    <label key={a.id} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={draft.notifyAdminIds.includes(a.id)}
                        onChange={(e) =>
                          set(
                            'notifyAdminIds',
                            e.target.checked
                              ? [...draft.notifyAdminIds, a.id]
                              : draft.notifyAdminIds.filter((x) => x !== a.id),
                          )
                        }
                      />
                      {a.displayName}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </fieldset>
        )}
        {showFields && (
          <div>
            <label className={LABEL}>说明</label>
            <textarea
              rows={2}
              value={draft.note}
              onChange={(e) => set('note', e.target.value)}
              className={INPUT}
            />
          </div>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.isRequired}
            onChange={(e) => set('isRequired', e.target.checked)}
          />
          必要（必要步骤不能删除，防止误删）
        </label>
        <Footer saving={saving} onClose={onClose} label="保存" />
      </form>
    </Modal>
  );
}
