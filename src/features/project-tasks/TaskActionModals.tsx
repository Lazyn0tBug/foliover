import { useState } from 'react';
import { completeMetaTask, type ProjectSetMetaTask } from '../../api/project-tasks.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';

export const LABEL = 'block text-xs font-medium text-slate-600 mb-1';
export const INPUT = 'w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-sm';

/** 视窗底部的取消与提交按钮 */
export function Footer({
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
 * 办理元任务：「提供资料后完成」要填说明（与材料清单有关的不必）；按项目办的要选项目。
 * 发布材料清单的，办理即发布；按材料清单提交的，本项目缺必需的材料时服务端拒绝并列出。
 */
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
  meta: Pick<ProjectSetMetaTask, 'id' | 'name' | 'completionMode' | 'provides' | 'materialRole'>;
  /** 按项目办时可选的项目；在任务上办一次时为空 */
  projects: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [projectId, setProjectId] = useState(projects.length === 1 ? projects[0]!.id : '');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsNote = meta.completionMode === 'PROVIDED' && !meta.materialRole;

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
        {meta.materialRole && (
          <p className="text-xs text-slate-500">
            {meta.materialRole === 'PUBLISH_LIST'
              ? '办理即发布这个任务的材料清单，项目人员随即看到清单。'
              : '完成前检查本项目必需的材料是否都已在项目材料中提交。'}
          </p>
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
