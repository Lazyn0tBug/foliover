import { useState } from 'react';
import {
  addProjectSetTask,
  discardProjectSetTask,
  updateProjectSetTask,
  type ProjectSetTask,
} from '../../api/project-tasks.ts';
import type { RubricModel } from '../../api/rubrics.ts';
import type { ReviewModel, TaskTemplate } from '../../api/templates.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import {
  TASK_KIND_LABELS,
  addableTemplates,
  defaultParentId,
  isStructural,
  predecessorChoices,
  taskRows,
} from './task-tree-form.ts';

const LABEL = 'block text-xs font-medium text-slate-600 mb-1';
const INPUT = 'w-full px-2.5 py-1.5 border border-slate-300 rounded-md text-sm';

function Footer({
  saving,
  onClose,
  label,
}: {
  saving: boolean;
  onClose: () => void;
  label: string;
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
        disabled={saving}
        className="px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
      >
        {saving ? '保存中...' : label}
      </button>
    </div>
  );
}

/** 增加任务：选一个启用的模板，默认放在模板上级复制出的任务之下 */
export function AddTaskModal({
  projectSetId,
  tasks,
  templates,
  onClose,
  onSaved,
}: {
  projectSetId: string;
  tasks: ProjectSetTask[];
  templates: TaskTemplate[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const choices = addableTemplates(templates);
  const [templateCode, setTemplateCode] = useState(choices[0]?.code ?? '');
  const template = choices.find((t) => t.code === templateCode);
  const [parentId, setParentId] = useState(defaultParentId(tasks, template));
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (code: string) => {
    setTemplateCode(code);
    setParentId(
      defaultParentId(
        tasks,
        choices.find((t) => t.code === code),
      ),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await addProjectSetTask(projectSetId, {
        templateCode,
        parentId: parentId || null,
        name: name.trim() || undefined,
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '增加任务失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="增加任务" size="md" onClose={onClose} closeDisabled={saving}>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className={LABEL}>任务模板</label>
          <select
            value={templateCode}
            onChange={(e) => pick(e.target.value)}
            className={`${INPUT} bg-white`}
          >
            {choices.map((t) => (
              <option key={t.code} value={t.code}>
                {t.name}（{TASK_KIND_LABELS[t.taskKind]}）
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL}>上级任务</label>
          <select
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            className={`${INPUT} bg-white`}
          >
            <option value="">按模板的上级</option>
            {taskRows(tasks).map(({ task, depth }) => (
              <option key={task.id} value={task.id}>
                {'　'.repeat(depth)}
                {task.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={LABEL}>名称（不填即用模板的名称）</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={template?.name}
            className={INPUT}
          />
        </div>
        <p className="text-xs text-slate-500">
          连同模板的预设办理步骤与默认材料集一起复制；之后修改模板不影响这个任务。
        </p>
        <Footer saving={saving} onClose={onClose} label="增加" />
      </form>
    </Modal>
  );
}

/** 修改任务：名称、次序、必要性、前置任务；评审另有评审模型与评分模型 */
export function EditTaskModal({
  projectSetId,
  task,
  tasks,
  reviewModels,
  rubrics,
  onClose,
  onSaved,
}: {
  projectSetId: string;
  task: ProjectSetTask;
  tasks: ProjectSetTask[];
  reviewModels: ReviewModel[];
  rubrics: RubricModel[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(task.name);
  const [sortOrder, setSortOrder] = useState(String(task.sortOrder));
  const [isRequired, setIsRequired] = useState(task.isRequired);
  const [predecessorIds, setPredecessorIds] = useState<string[]>(task.predecessorIds);
  const [reviewModelId, setReviewModelId] = useState(task.reviewModelId ?? '');
  const [rubricId, setRubricId] = useState(task.rubricId ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const review = task.taskKind === 'REVIEW';
  const started = task.startedAt !== null;
  const choices = predecessorChoices(tasks, task);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateProjectSetTask(projectSetId, task.id, {
        name: name.trim(),
        sortOrder: Number(sortOrder),
        isRequired,
        ...(isStructural(task) || started ? {} : { predecessorIds }),
        ...(review ? { reviewModelId: reviewModelId || null, rubricId: rubricId || null } : {}),
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '修改任务失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`修改任务 · ${task.name}`} size="md" onClose={onClose} closeDisabled={saving}>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label className={LABEL}>名称</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={INPUT}
            />
          </div>
          <div>
            <label className={LABEL}>次序</label>
            <input
              type="number"
              min={1}
              max={999}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className={INPUT}
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={isRequired}
            onChange={(e) => setIsRequired(e.target.checked)}
          />
          必要：必要的任务不能废弃，要先改为不必要
        </label>
        {!isStructural(task) && (
          <div>
            <label className={LABEL}>前置任务：这些任务没有完成，本任务不能开始</label>
            {started ? (
              <p className="text-xs text-slate-400">任务已经开始，前置任务不能再改</p>
            ) : choices.length === 0 ? (
              <p className="text-xs text-slate-400">没有可选的任务</p>
            ) : (
              <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                {choices.map((c) => (
                  <label key={c.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={predecessorIds.includes(c.id)}
                      onChange={(e) =>
                        setPredecessorIds((ids) =>
                          e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id),
                        )
                      }
                    />
                    {c.name}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
        {review && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>
                评审模型{task.startedAt ? '（已开评，不能改选）' : ''}
              </label>
              <select
                disabled={!!task.startedAt}
                value={reviewModelId}
                onChange={(e) => setReviewModelId(e.target.value)}
                className={`${INPUT} bg-white`}
              >
                <option value="">未选</option>
                {reviewModels
                  .filter((m) => m.isActive || m.id === task.reviewModelId)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.isActive ? '' : '（已停用）'}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className={LABEL}>评分模型</label>
              <select
                value={rubricId}
                onChange={(e) => setRubricId(e.target.value)}
                className={`${INPUT} bg-white`}
              >
                <option value="">未选</option>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        <Footer saving={saving} onClose={onClose} label="保存" />
      </form>
    </Modal>
  );
}

/** 废弃任务：填写原因并再次确认；下级任务、元任务与材料清单一并删除 */
export function DiscardTaskModal({
  projectSetId,
  task,
  tasks,
  onClose,
  onSaved,
}: {
  projectSetId: string;
  task: ProjectSetTask;
  tasks: ProjectSetTask[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const childCount = taskRows(tasks).filter((r) => {
    let p = r.task.parentId;
    while (p) {
      if (p === task.id) return true;
      p = tasks.find((t) => t.id === p)?.parentId ?? null;
    }
    return false;
  }).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await discardProjectSetTask(projectSetId, task.id, { reason: reason.trim() });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '废弃任务失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`废弃任务 · ${task.name}`} size="md" onClose={onClose} closeDisabled={saving}>
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-3">
        <p className="text-sm text-slate-700">
          废弃后，这个任务{childCount > 0 ? `及其下的 ${childCount} 个任务` : ''}
          连同办理步骤与材料清单一并删除，只留审计记录，不能恢复。
        </p>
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
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          我确认废弃这个任务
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
            disabled={saving || !confirmed || !reason.trim()}
            className="px-3.5 py-1.5 rounded-md bg-red-600 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
          >
            {saving ? '正在废弃...' : '废弃'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
