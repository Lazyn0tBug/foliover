import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { MaterialRef } from '../../../packages/domain/src/skeleton/types.ts';
import { apiFetch } from '../../lib/api.ts';
import { ACTIVITY_STATUS_META } from '../../lib/labels.ts';
import { errorMessage } from '../../lib/errors.ts';

export function CreateActivityModal({
  projectId,
  defaultStageCode,
  stages,
  existingActivities,
  onClose,
  onCreated,
}: {
  projectId: string;
  defaultStageCode: string;
  stages: any[];
  existingActivities: any[];
  onClose: () => void;
  onCreated: (activityId: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [stageCode, setStageCode] = useState(defaultStageCode);
  const [description, setDescription] = useState('');
  const [dependsOnActivityId, setDependsOnActivityId] = useState('');
  const [activityType, setActivityType] = useState<'MONTHLY_AUDIT' | 'CHECKPOINT'>('MONTHLY_AUDIT');
  const [materials, setMaterials] = useState<MaterialRef[]>([
    {
      id: `mat_${Date.now()}`,
      title: '评审汇报材料（线下审阅）',
      versionTag: 'v1.0',
      isOnline: false,
      description: '线下会议室或内网共享盘分发',
    },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const cleanMaterials = materials
        .filter((m) => m.title.trim())
        .map((m, idx) => ({
          ...m,
          id: m.id.trim() || `mat_${idx + 1}`,
          title: m.title.trim(),
          onlineUrl: m.isOnline ? m.onlineUrl?.trim() || undefined : undefined,
        }));

      const res = await apiFetch<{ id: string }>(`/projects/${projectId}/activities`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          stageCode,
          activityType,
          description: description.trim() || undefined,
          dependsOnActivityId: dependsOnActivityId || null,
          materials: cleanMaterials,
        }),
      });
      onCreated(res.id);
    } catch (err) {
      setError(errorMessage(err, '创建活动失败'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">新建检查活动</h2>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 rounded-lg border border-blue-200 bg-blue-50 text-xs text-blue-900">
          评审（立项、设计、初验、终验等）在「评审」页统一安排，可一次包含多个项目；这里只建月度检查或检查点。
        </div>

        {error && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">所属阶段 *</label>
              <select
                value={stageCode}
                onChange={(e) => setStageCode(e.target.value)}
                className="w-full rounded border border-slate-300 px-3 py-1.5 bg-white"
              >
                {stages.map((s) => (
                  <option key={s.stageCode} value={s.stageCode}>
                    {s.sortOrder}. {s.name} ({s.stageCode})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">活动标题 *</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：架构安全与性能阈值评审"
                className="w-full rounded border border-slate-300 px-3 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">活动类型 *</label>
              <select
                value={activityType}
                onChange={(e) => setActivityType(e.target.value as 'MONTHLY_AUDIT' | 'CHECKPOINT')}
                className="w-full rounded border border-slate-300 px-3 py-1.5 bg-white"
              >
                <option value="MONTHLY_AUDIT">月度检查</option>
                <option value="CHECKPOINT">检查点</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                前置软依赖活动（可选）
              </label>
              <select
                value={dependsOnActivityId}
                onChange={(e) => setDependsOnActivityId(e.target.value)}
                className="w-full rounded border border-slate-300 px-3 py-1.5 bg-white"
              >
                <option value="">无前置依赖</option>
                {existingActivities.map((a) => (
                  <option key={a.id} value={a.id}>
                    [{a.stageName}] {a.title} ({ACTIVITY_STATUS_META[a.status]?.label ?? a.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">活动说明</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded border border-slate-300 px-3 py-1.5"
            />
          </div>

          {/* Materials list with isOnline */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-medium text-slate-700">
                评审材料登记（支持线上链接与线下交付说明）
              </label>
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
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                <Plus className="w-3 h-3" /> 添加材料条目
              </button>
            </div>
            <div className="space-y-2">
              {materials.map((m, idx) => (
                <div
                  key={m.id}
                  className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 space-y-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      required
                      value={m.title}
                      onChange={(e) =>
                        setMaterials((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)),
                        )
                      }
                      placeholder="材料名称 *"
                      className="flex-1 min-w-44 rounded border border-slate-300 bg-white px-2.5 py-1"
                    />
                    <input
                      value={m.versionTag ?? ''}
                      onChange={(e) =>
                        setMaterials((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, versionTag: e.target.value } : x,
                          ),
                        )
                      }
                      placeholder="版本如 v1.0"
                      className="w-24 rounded border border-slate-300 bg-white px-2.5 py-1 font-mono"
                    />
                    <label className="inline-flex items-center gap-1.5 cursor-pointer px-2">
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
                      线上材料 (isOnline)
                    </label>
                    <button
                      type="button"
                      onClick={() => setMaterials((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {m.isOnline ? (
                      <input
                        value={m.onlineUrl ?? ''}
                        onChange={(e) =>
                          setMaterials((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, onlineUrl: e.target.value } : x,
                            ),
                          )
                        }
                        placeholder="线上访问地址 URL（如 https://...）"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 font-mono"
                      />
                    ) : (
                      <div className="px-2.5 py-1 text-[11px] text-slate-500 bg-white border border-slate-200 rounded">
                        线下传阅材料（无需上传文件即可直接发起评审）
                      </div>
                    )}
                    <input
                      value={m.description ?? ''}
                      onChange={(e) =>
                        setMaterials((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, description: e.target.value } : x,
                          ),
                        )
                      }
                      placeholder="备注 / 查阅指引（选填）"
                      className="rounded border border-slate-300 bg-white px-2.5 py-1"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
            >
              {submitting ? '正在创建...' : '创建活动并进入时间线'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
