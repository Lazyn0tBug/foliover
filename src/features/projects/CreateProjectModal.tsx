import { useState } from 'react';
import { X } from 'lucide-react';
import type { DictItem } from '../../api/account.ts';
import type { AdminUser } from '../../api/admin.ts';
import type { Batch, StageOption } from '../../api/catalog.ts';
import { createProject, type VisibilityScope } from '../../api/projects.ts';
import { errorMessage } from '../../lib/errors.ts';

export function CreateProjectModal({
  depts,
  industries,
  users,
  stages,
  batches,
  onClose,
  onCreated,
}: {
  depts: DictItem[];
  industries: DictItem[];
  users: AdminUser[];
  stages: StageOption[];
  batches: Batch[];
  onClose: () => void;
  onCreated: (projectId: string) => void;
}) {
  const [projectCode, setProjectCode] = useState(
    `PRJ-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 900 + 100))}`,
  );
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [deptCode, setDeptCode] = useState(depts[0]?.code ?? 'DEPT_RD');
  const [industryCode, setIndustryCode] = useState(industries[0]?.code ?? 'IND_MFG');
  const [ownerId, setOwnerId] = useState(
    users.find((u) => u.username === 'chen_dev')?.id ?? users[0]?.id ?? '',
  );
  const [currentStageCode, setCurrentStageCode] = useState(stages[0]?.stageCode ?? 'INITIATION');
  const [visibilityScope, setVisibilityScope] = useState<VisibilityScope>('PUBLIC_INTERNAL');
  const [batchId, setBatchId] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await createProject({
        projectCode,
        name,
        description,
        deptCode,
        industryCode,
        ownerId,
        currentStageCode,
        visibilityScope,
        memberIds,
        batchId: batchId || null,
      });
      onCreated(res.id);
    } catch (err) {
      setError(errorMessage(err, '创建项目失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">新建项目（极简骨架）</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">项目编号</label>
              <input
                type="text"
                required
                value={projectCode}
                onChange={(e) => setProjectCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">当前所处阶段</label>
              <select
                value={currentStageCode}
                onChange={(e) => setCurrentStageCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                {stages.map((st) => (
                  <option key={st.stageCode} value={st.stageCode}>
                    {st.sortOrder}. {st.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">项目批次</label>
            <select
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
            >
              <option value="">（暂不归入批次）</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">项目名称</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：智慧能源调度平台二期"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">所属部门</label>
              <select
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                {depts.map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                所属行业（用于专家回避）
              </label>
              <select
                value={industryCode}
                onChange={(e) => setIndustryCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                {industries.map((i) => (
                  <option key={i.code} value={i.code}>
                    {i.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">项目负责人</label>
              <select
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} ({u.username})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">可见范围</label>
              <select
                value={visibilityScope}
                onChange={(e) => setVisibilityScope(e.target.value as VisibilityScope)}
                className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm bg-white"
              >
                <option value="PUBLIC_INTERNAL">全员可见</option>
                <option value="DEPT_ONLY">仅本部门可见</option>
                <option value="RESTRICTED">仅项目成员可见</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              其他项目成员（可选）
            </label>
            <div className="max-h-32 overflow-y-auto border border-slate-200 rounded-md p-2 space-y-1">
              {users
                .filter((u) => u.id !== ownerId)
                .map((u) => (
                  <label
                    key={u.id}
                    className="flex items-center gap-2 text-xs text-slate-700 py-0.5 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={memberIds.includes(u.id)}
                      onChange={(e) =>
                        setMemberIds((prev) =>
                          e.target.checked ? [...prev, u.id] : prev.filter((id) => id !== u.id),
                        )
                      }
                    />
                    <span>{u.displayName}</span>
                    <span className="text-slate-400 font-mono">({u.deptCode})</span>
                  </label>
                ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">项目简介</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium text-slate-700"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {submitting ? '正在创建...' : '确认创建项目'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
