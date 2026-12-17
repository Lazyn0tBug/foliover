import { useState } from 'react';
import { AlertTriangle, Play, Save } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { rubricVersionLabel } from '../../lib/rubric-options.ts';
import { ObjectiveEntryPanel } from './ObjectiveEntryPanel.tsx';
import { errorMessage } from '../../lib/errors.ts';

export function PreparingExecutionEditor({
  execution,
  dependencyPassed,
  rubricLocked,
  rubrics,
  taskExperts,
  reviewId,
  onNavigate,
  onUpdated,
  onError,
}: {
  execution: any;
  /** v6：评审项的评分模型在评审中统一设置，执行层只读。 */
  rubricLocked: boolean;
  dependencyPassed: boolean;
  rubrics: any[];
  /** v6：评审项的专家来自评审任务（含此项目的未取消任务的承办人），开评时以任务为准。 */
  taskExperts: any[];
  reviewId: string | null;
  onNavigate: (route: string) => void;
  onUpdated: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [rubricId, setRubricId] = useState<string>(execution.rubricId ?? '');
  const [scoreCap, setScoreCap] = useState<string>(
    execution.scoreCap !== null && execution.scoreCap !== undefined
      ? String(execution.scoreCap)
      : '',
  );
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [objectiveReloadKey, setObjectiveReloadKey] = useState(0);
  const [objectiveProgress, setObjectiveProgress] = useState<{
    total: number;
    entered: number;
  }>(execution.objectiveProgress ?? { total: 0, entered: 0 });
  const objectiveIncomplete = objectiveProgress.entered < objectiveProgress.total;

  const savePrep = async () => {
    const res = await apiFetch<{ clearedObjectiveItemIds?: string[] }>(
      `/executions/${execution.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          rubricId: rubricId || null,
          scoreCap: scoreCap.trim() ? Number(scoreCap) : null,
        }),
      },
    );
    // v7.2：换评分模型时后端按新快照重算客观数据，不再适用的项会被清除
    setObjectiveReloadKey((k) => k + 1);
    return res.clearedObjectiveItemIds ?? [];
  };

  const handleSavePrep = async () => {
    setSaving(true);
    onError('');
    try {
      const cleared = await savePrep();
      onUpdated(
        cleared.length > 0
          ? `筹备节点配置已保存；新评分模型不再适用的 ${cleared.length} 项客观数据已清除，请核对。`
          : '筹备节点配置已保存（尚未向专家派发待办）。',
      );
    } catch (err) {
      onError(errorMessage(err, '保存筹备配置失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleStart = async () => {
    setStarting(true);
    onError('');
    try {
      await savePrep();
      await apiFetch(`/executions/${execution.id}/start`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      onUpdated(
        `第 ${execution.depth} 次评审已正式启动，已向 ${taskExperts.length} 位任务专家发送待办。`,
      );
    } catch (err) {
      onError(errorMessage(err, '启动评审失败'));
    } finally {
      setStarting(false);
    }
  };

  return (
    <section className="bg-white border border-blue-300 rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            并行筹备工作区 · D{execution.depth}#{execution.sequenceNo}（筹备中 PREPARING）
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            在前置依赖通过前即可调整封顶分；点击「正式发起打分」时才校验前置依赖，并按评审任务确定专家、派发待办
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSavePrep}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Save className="w-3.5 h-3.5" /> {saving ? '保存中...' : '保存筹备方案'}
          </button>
          <button
            type="button"
            disabled={starting || taskExperts.length === 0 || objectiveIncomplete}
            title={
              objectiveIncomplete
                ? `客观数据尚未录完（${objectiveProgress.entered}/${objectiveProgress.total}）`
                : undefined
            }
            onClick={handleStart}
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <Play className="w-3.5 h-3.5" /> {starting ? '正在启动...' : '正式发起打分'}
          </button>
        </div>
      </div>

      {!dependencyPassed && (
        <div className="p-2.5 rounded border border-amber-200 bg-amber-50 text-xs text-amber-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          前置依赖活动尚未通过：您现在可以先保存筹备方案，但此时点击「正式发起打分」将被领域校验拦截（409）。
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="md:col-span-2">
          <label className="block font-medium text-slate-700 mb-1">
            {rubricLocked
              ? '评分模型（在评审中统一设置）'
              : '选用完成的评分模型版本（启动后快照固化）'}
          </label>
          <select
            disabled={rubricLocked}
            value={rubricId}
            onChange={(e) => setRubricId(e.target.value)}
            className="w-full rounded border border-slate-300 px-3 py-1.5 bg-white"
          >
            <option value="">-- 请选择完成的评分模型版本 --</option>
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
          <label className="block font-medium text-slate-700 mb-1">
            本次满分封顶（留空不封顶）
          </label>
          <input
            type="number"
            min={1}
            value={scoreCap}
            onChange={(e) => setScoreCap(e.target.value)}
            placeholder="例如 100 或 85"
            className="w-full rounded border border-slate-300 px-3 py-1.5 font-mono"
          />
        </div>
      </div>

      {objectiveIncomplete && (
        <div className="p-2.5 rounded border border-amber-200 bg-amber-50 text-xs text-amber-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          客观数据是专家评审的依据：还有 {objectiveProgress.total - objectiveProgress.entered}{' '}
          项未录完，全部录完后才能正式发起打分。
        </div>
      )}

      <ObjectiveEntryPanel
        execId={execution.id}
        reloadKey={objectiveReloadKey}
        onProgress={setObjectiveProgress}
      />

      <div className="space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-slate-700">
            评审专家（来自评审任务分派，共 {taskExperts.length} 人）
          </span>
          {reviewId && (
            <button
              type="button"
              onClick={() => onNavigate(`/reviews/${reviewId}`)}
              className="text-blue-600 hover:underline"
            >
              去评审分派任务
            </button>
          )}
        </div>
        {taskExperts.length === 0 ? (
          <div className="p-2.5 rounded border border-amber-200 bg-amber-50 text-amber-800">
            该项目尚未分派专家，请先在评审中分派任务后再开评。
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {taskExperts.map((e) => (
              <span
                key={e.userId}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-200 bg-slate-50"
              >
                <span className="font-medium text-slate-900">{e.displayName}</span>
                <span className="text-[11px] text-slate-500 font-mono">
                  {e.deptCode} · {e.industryCode}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
