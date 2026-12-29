import { useState } from 'react';
import {
  addMetaTask,
  completeMetaTask,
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
  META_TASK_ACTOR_LABELS,
  NOTIFY_ROLES,
  NOTIFY_ROLE_LABELS,
  metaTaskBody,
  metaTaskDraft,
  notifiesAdmins,
  notifiesMembers,
  toggleRole,
  type MetaTaskDraft,
} from './progress-form.ts';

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

const LABEL = 'block text-xs font-medium text-slate-600 mb-1';
const INPUT = 'w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-sm';
const PHASES = [
  ['PREPARE', '准备'],
  ['EXECUTE', '实施'],
  ['CONFIRM', '确认'],
] as const;

function Footer({
  saving,
  onClose,
  label,
  danger,
  disabled,
}: {
  saving: boolean;
  onClose: () => void;
  label: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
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
        disabled={saving || disabled}
        className={`px-3.5 py-1.5 rounded-md text-xs font-medium text-white disabled:opacity-60 ${
          danger ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'
        }`}
      >
        {saving ? '处理中...' : label}
      </button>
    </div>
  );
}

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
      setError(errorMessage(err, '保存元任务失败'));
    } finally {
      setSaving(false);
    }
  };

  const usable = templates.filter((t) => t.isActive);
  const showFields = Boolean(meta) || !fromTemplate;
  return (
    <Modal
      title={meta ? `修改元任务 · ${meta.name}` : `增加元任务 · ${task.name}`}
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
              从元任务模板复制
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={!fromTemplate} onChange={() => setFromTemplate(false)} />
              临时写一项
            </label>
          </div>
        )}
        {!meta && fromTemplate && (
          <div>
            <label className={LABEL}>元任务模板</label>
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
          必要（必要的元任务不能删除，只为防止误删）
        </label>
        <Footer saving={saving} onClose={onClose} label="保存" />
      </form>
    </Modal>
  );
}

/** 办理元任务：「提供资料后完成」要填说明；按项目办的要选项目 */
export function CompleteMetaTaskModal({
  projectSetId,
  taskId,
  meta,
  projects,
  onClose,
  onSaved,
}: {
  projectSetId: string;
  taskId: string;
  meta: Pick<ProjectSetMetaTask, 'id' | 'name' | 'completionMode' | 'provides'>;
  /** 按项目办时可选的项目；在任务上办一次时为空 */
  projects: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [projectId, setProjectId] = useState(projects.length === 1 ? projects[0]!.id : '');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsNote = meta.completionMode === 'PROVIDED';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await completeMetaTask(projectSetId, taskId, meta.id, {
        projectId: projectId || null,
        note: note.trim() || null,
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '办理失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`办理 · ${meta.name}`} size="md" onClose={onClose} closeDisabled={saving}>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        {projects.length > 1 && (
          <div>
            <label className={LABEL}>项目</label>
            <select
              required
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className={`${INPUT} bg-white`}
            >
              <option value="">请选择</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {projects.length === 1 && (
          <p className="text-sm text-slate-700">项目：{projects[0]!.name}</p>
        )}
        <div>
          <label className={LABEL}>
            {needsNote
              ? `提供的资料说明（${meta.provides.join('、') || '资料'}）`
              : '说明（可不填）'}
          </label>
          <textarea
            required={needsNote}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className={INPUT}
          />
        </div>
        <Footer saving={saving} onClose={onClose} label="完成" />
      </form>
    </Modal>
  );
}

/** 须填原因的操作：撤回完成、把项目移出任务 */
export function ReasonModal({
  title,
  description,
  label,
  danger,
  onSubmit,
  onClose,
}: {
  title: string;
  description: string;
  label: string;
  danger?: boolean;
  onSubmit: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSubmit(reason.trim());
    } catch (err) {
      setError(errorMessage(err, `${label}失败`));
      setSaving(false);
    }
  };
  return (
    <Modal title={title} size="md" onClose={onClose} closeDisabled={saving}>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <p className="text-sm text-slate-700">{description}</p>
        <div>
          <label className={LABEL}>原因</label>
          <textarea
            required
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={INPUT}
          />
        </div>
        <Footer
          saving={saving}
          onClose={onClose}
          label={label}
          danger={danger}
          disabled={!reason.trim()}
        />
      </form>
    </Modal>
  );
}
