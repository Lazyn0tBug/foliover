import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';
import { updateActivity, type ActivityDetail } from '../../api/executions.ts';
import { getProject, type ProjectActivity } from '../../api/projects.ts';
import type { RubricVersionOption } from '../../lib/rubric-options.ts';
import { rubricVersionLabel } from '../../lib/rubric-options.ts';
import { errorMessage } from '../../lib/errors.ts';

export function EditActivityModal({
  activity,
  reviewSpec,
  rubrics,
  projectId,
  onClose,
  onSaved,
}: {
  activity: ActivityDetail['activity'];
  reviewSpec: ActivityDetail['reviewSpec'];
  rubrics: RubricVersionOption[];
  projectId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(activity.title);
  const [description, setDescription] = useState(activity.description ?? '');
  const [dependsOnActivityId, setDependsOnActivityId] = useState(
    activity.dependsOnActivityId ?? '',
  );
  const [rubricId, setRubricId] = useState(reviewSpec?.rubricId ?? '');
  const [materials, setMaterials] = useState<MaterialRef[]>(
    Array.isArray(activity.materials) ? activity.materials : [],
  );
  const [projectActivities, setProjectActivities] = useState<ProjectActivity[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getProject(projectId)
      .then((res) => setProjectActivities(res.activities.filter((a) => a.id !== activity.id)))
      .catch(() => {});
  }, [projectId, activity.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateActivity(activity.id, {
        title: title.trim(),
        description: description.trim() || null,
        dependsOnActivityId: dependsOnActivityId || null,
        ...(activity.reviewId ? {} : { rubricId: rubricId || null }),
        materials: materials
          .filter((m) => m.title.trim())
          .map((m, i) => ({
            ...m,
            id: m.id.trim() || `mat_${i + 1}`,
            title: m.title.trim(),
            onlineUrl: m.isOnline ? m.onlineUrl?.trim() || undefined : undefined,
          })),
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '更新失败'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">编辑评审活动与材料</h2>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">活动标题</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {activity.reviewId ? '评分模型（在评审中统一设置）' : '关联评分模型'}
              </label>
              <select
                disabled={Boolean(activity.reviewId)}
                value={rubricId}
                onChange={(e) => setRubricId(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="">暂不指定</option>
                {rubrics
                  .filter((r) => r.completed || r.id === rubricId)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {rubricVersionLabel(r)}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">前置依赖活动</label>
              <select
                value={dependsOnActivityId}
                onChange={(e) => setDependsOnActivityId(e.target.value)}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 bg-white"
              >
                <option value="">无前置依赖</option>
                {projectActivities.map((a) => (
                  <option key={a.id} value={a.id}>
                    [{a.stageName}] {a.title}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">说明</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-medium text-slate-700">材料定义</label>
              <button
                type="button"
                onClick={() =>
                  setMaterials((prev) => [
                    ...prev,
                    {
                      id: `mat_${Date.now()}_${prev.length}`,
                      title: '',
                      versionTag: 'v1.0',
                      isOnline: false,
                    },
                  ])
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50"
              >
                <Plus className="w-3 h-3" /> 添加材料
              </button>
            </div>
            {materials.map((m, idx) => (
              <div
                key={m.id}
                className="p-2.5 rounded border border-slate-200 bg-slate-50 space-y-2"
              >
                <div className="flex items-center gap-2">
                  <input
                    required
                    value={m.title}
                    onChange={(e) =>
                      setMaterials((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)),
                      )
                    }
                    placeholder="材料标题"
                    className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1"
                  />
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={m.isOnline}
                      onChange={(e) =>
                        setMaterials((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, isOnline: e.target.checked } : x,
                          ),
                        )
                      }
                    />
                    线上链接
                  </label>
                  <button
                    type="button"
                    onClick={() => setMaterials((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                {m.isOnline && (
                  <input
                    value={m.onlineUrl ?? ''}
                    onChange={(e) =>
                      setMaterials((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, onlineUrl: e.target.value } : x)),
                      )
                    }
                    placeholder="https://..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono"
                  />
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded border border-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded bg-blue-600 text-white font-medium"
            >
              {saving ? '保存中...' : '保存修改'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function RevokeModal({
  exec,
  isAbort,
  onClose,
  onConfirm,
}: {
  exec: { depth: number; sequenceNo: number };
  isAbort: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError('撤回原因不能为空');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(errorMessage(err, '操作失败'));
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900">
            {isAbort
              ? `中止并撤回打分中节点 D${exec.depth}#${exec.sequenceNo}`
              : `末端撤回作废 D${exec.depth}#${exec.sequenceNo}`}
          </h3>
          <button type="button" onClick={onClose} className="text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          {isAbort
            ? '中止后本次已提交的部分打分保留审计留痕，执行节点标记为已撤回旁枝（不消耗有效重评次数），活动回退到上一有效结果或 PENDING。'
            : '撤回作废当前主链末端节点后，该节点作为已撤回旁枝保留于时间线（不计重评次数），活动状态同步按剩余有效链重新投影。'}
        </p>
        {error && (
          <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-700">
            {error}
          </div>
        )}
        <form onSubmit={handleConfirm} className="space-y-4">
          <textarea
            rows={3}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="请填写撤回原因（必填，永久写入审计日志）"
            className="w-full rounded border border-slate-300 px-3 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded border border-slate-300 text-xs"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-60"
            >
              {submitting ? '正在撤回...' : '确认撤回作废'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
