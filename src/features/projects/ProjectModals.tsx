import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { listUsers, type AdminUser } from '../../api/admin.ts';
import { listBatches, type Batch, type StageOption } from '../../api/catalog.ts';
import {
  setProjectMembers,
  updateProject,
  type ProjectMember,
  type ProjectRecord,
  type VisibilityScope,
} from '../../api/projects.ts';
import { errorMessage } from '../../lib/errors.ts';

export function EditProjectModal({
  project,
  stages,
  canEditBatch,
  onClose,
  onSaved,
}: {
  project: ProjectRecord;
  stages: StageOption[];
  canEditBatch: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState<string>(project.batchId ?? '');
  useEffect(() => {
    if (!canEditBatch) return;
    void listBatches().then((d) => setBatches(d.batches));
  }, [canEditBatch]);
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? '');
  const [currentStageCode, setCurrentStageCode] = useState(project.currentStageCode ?? '');
  const [visibilityScope, setVisibilityScope] = useState(project.visibilityScope);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateProject(project.id, {
        name: name.trim(),
        description: description.trim() || null,
        currentStageCode: currentStageCode || null,
        visibilityScope,
        ...(canEditBatch ? { batchId: batchId || null } : {}),
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">调整项目属性与阶段</h2>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-3 text-xs">
          <div>
            <label className="block text-slate-700 mb-1">项目名称</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5"
            />
          </div>
          <div>
            <div>
              <label className="block text-slate-700 mb-1">当前阶段</label>
              <select
                value={currentStageCode}
                onChange={(e) => setCurrentStageCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                {stages.map((s) => (
                  <option key={s.stageCode} value={s.stageCode}>
                    {s.sortOrder}. {s.name}
                  </option>
                ))}
              </select>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              项目状态不在这里改：哪个研发阶段的评审通过，项目就显示该阶段设定的状态。
            </p>
          </div>
          <div>
            <label className="block text-slate-700 mb-1">可见范围</label>
            <select
              value={visibilityScope}
              onChange={(e) => setVisibilityScope(e.target.value as VisibilityScope)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
            >
              <option value="PUBLIC_INTERNAL">全员可见</option>
              <option value="DEPT_ONLY">仅本部门可见</option>
              <option value="RESTRICTED">仅项目成员可见</option>
            </select>
          </div>
          {canEditBatch && (
            <div>
              <label className="block text-slate-700 mb-1">项目批次</label>
              <select
                value={batchId}
                onChange={(e) => setBatchId(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="">（不归入批次）</option>
                {project.batchId && !batches.some((b) => b.id === project.batchId) && (
                  <option value={project.batchId}>当前批次</option>
                )}
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-slate-700 mb-1">简介</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded border border-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-1.5 rounded bg-blue-600 text-white font-medium"
            >
              {saving ? '保存中...' : '保存'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function MembersModal({
  projectId,
  currentMembers,
  onClose,
  onSaved,
}: {
  projectId: string;
  currentMembers: ProjectMember[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [selected, setSelected] = useState<Array<{ userId: string; role: 'OWNER' | 'MEMBER' }>>(
    currentMembers.map((m) => ({ userId: m.userId, role: m.role })),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void listUsers({ pageSize: 100 })
      .then((d) => setUsers(d.items))
      .catch(() => {});
  }, []);

  const handleSave = async () => {
    setError(null);
    try {
      await setProjectMembers(projectId, { members: selected });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存成员失败'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">维护项目成员</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100">
          {users.map((u) => {
            const existing = selected.find((s) => s.userId === u.id);
            return (
              <div key={u.id} className="px-3 py-2 flex items-center justify-between text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(existing)}
                    onChange={(e) => {
                      if (e.target.checked)
                        setSelected((p) => [...p, { userId: u.id, role: 'MEMBER' }]);
                      else setSelected((p) => p.filter((s) => s.userId !== u.id));
                    }}
                  />
                  <span className="font-medium text-slate-900">{u.displayName}</span>
                  <span className="text-slate-400 font-mono">{u.deptCode}</span>
                </label>
                {existing && (
                  <select
                    value={existing.role}
                    onChange={(e) =>
                      setSelected((p) =>
                        p.map((s) =>
                          s.userId === u.id
                            ? { ...s, role: e.target.value as 'OWNER' | 'MEMBER' }
                            : s,
                        ),
                      )
                    }
                    className="border border-slate-300 rounded px-2 py-0.5 bg-white"
                  >
                    <option value="OWNER">负责人</option>
                    <option value="MEMBER">成员</option>
                  </select>
                )}
              </div>
            );
          })}
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 text-xs"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white"
          >
            保存成员
          </button>
        </div>
      </div>
    </div>
  );
}
