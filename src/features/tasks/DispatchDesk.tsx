import { useEffect, useState } from 'react';
import { Shuffle } from 'lucide-react';
import { FeedbackNotice } from '../../components/Notice.tsx';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import {
  activeTasks as activeTasksOf,
  avoidedPairs,
  candidateIdsForPreview,
  capText,
  clampPerProject,
  coverage as coverageOf,
  nameLookup,
  paramsFromForm,
  projectLabelLookup,
  shortProjects as shortProjectsOf,
  toggleExcluded,
  type DispatchParams,
  type TaskViewRow,
} from './dispatch/dispatch-draft.ts';
import { useDispatch } from './dispatch/useDispatch.ts';
import { DispatchPreviewPanel, DispatchTaskList } from './dispatch/DispatchParts.tsx';

/**
 * 分派台（DOC-00 §3.1 任务与分派）：一个评审 + 一批专家 → 生成预案 → 人工调整 → 确认。
 * 任务 = 分派给一位专家的若干项目；任务中有项目开评即锁定，锁定任务只能经「更换专家」调整。
 * 重新分派只动未开评的项目：锁定任务里的专家计入每个项目的人数，也计入专家自己的项目数上限。
 *
 * 规则在 dispatch/dispatch-draft.ts，数据读写在 dispatch/useDispatch.ts，
 * 任务列表与预案编辑在 dispatch/DispatchParts.tsx；本组件只管表单状态与组装。
 */

export function DispatchDesk({
  reviewId,
  closed,
  savedParams,
  needsDispatchCount,
  onChanged,
}: {
  reviewId: string;
  closed: boolean;
  /** 上次确认分派时的参数，重新分派时预填。 */
  savedParams: DispatchParams | null;
  needsDispatchCount: number;
  onChanged: () => void;
}) {
  const d = useDispatch(reviewId, onChanged);
  const [perProject, setPerProject] = useState<number>(savedParams?.expertsPerProject ?? 3);
  const [cap, setCap] = useState<string>(savedParams ? capText(savedParams) : '');
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const { confirm: askConfirm, confirmDialog } = useConfirm();

  useEffect(() => {
    if (!savedParams) return;
    setPerProject(savedParams.expertsPerProject);
    setCap(capText(savedParams));
  }, [savedParams?.expertsPerProject, savedParams?.maxProjectsPerExpert]);

  /** 生成预案；按上次参数时先把表单改回上次的参数 */
  const runPreview = (opts?: { useSaved?: boolean }) => {
    const useSaved = opts?.useSaved && savedParams;
    if (useSaved) {
      setPerProject(savedParams.expertsPerProject);
      setCap(capText(savedParams));
    }
    void d.runPreview(
      useSaved ? savedParams : paramsFromForm(perProject, cap),
      candidateIdsForPreview(d.roster, excluded),
    );
  };

  const cancelTask = async (row: TaskViewRow) => {
    const who = row.assignee?.displayName ?? '该专家';
    const ok = await askConfirm({
      title: '取消任务',
      message: `取消「${who}」的任务？其中的项目需要重新分派。`,
      confirmLabel: '取消任务',
      danger: true,
    });
    if (ok) await d.cancelTask(row);
  };

  const activeTasks = activeTasksOf(d.tasks);
  const coverage = coverageOf(d.preview, d.draft);

  return (
    <section className="bg-white border border-slate-200 rounded-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
        <h2 className="text-sm font-semibold text-slate-900">
          任务与分派（{activeTasks.length} 个任务）
        </h2>
        {needsDispatchCount > 0 && !closed && (
          <span className="text-[11px] text-amber-700">
            {needsDispatchCount} 个未开评项目专家人数不足
          </span>
        )}
      </div>

      <FeedbackNotice feedback={d.message} />

      <DispatchTaskList
        tasks={activeTasks}
        closed={closed}
        busy={d.busy}
        onCancel={(row) => void cancelTask(row)}
      />

      {!closed && (
        <div className="border-t border-slate-100 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="block text-[11px] font-medium text-slate-600 mb-1">
                每个项目专家数
              </span>
              <input
                type="number"
                min={1}
                max={20}
                value={perProject}
                onChange={(e) => setPerProject(clampPerProject(e.target.value))}
                className="w-20 rounded-md border border-slate-300 px-2 py-1.5 tabular-nums"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-medium text-slate-600 mb-1">
                每位专家最多项目数（留空不限）
              </span>
              <input
                type="number"
                min={1}
                value={cap}
                onChange={(e) => setCap(e.target.value)}
                className="w-24 rounded-md border border-slate-300 px-2 py-1.5 tabular-nums"
              />
            </label>
            <button
              type="button"
              disabled={d.busy}
              onClick={() => runPreview()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-60"
            >
              <Shuffle className="w-3.5 h-3.5" />
              {activeTasks.length > 0 ? '生成重新分派预案' : '生成分派预案'}
            </button>
            {savedParams && needsDispatchCount > 0 && (
              <button
                type="button"
                disabled={d.busy}
                onClick={() => runPreview({ useSaved: true })}
                className="px-3.5 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-60"
              >
                按上次参数重新分派
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            只分派未开评的项目；已锁定任务里的专家计入每个项目的人数，也计入专家的项目数上限。确认前不会通知任何人。
          </p>

          {d.preview && (
            <DispatchPreviewPanel
              preview={d.preview}
              draft={d.draft}
              roster={d.roster}
              excluded={excluded}
              shortProjects={shortProjectsOf(d.preview, coverage)}
              coverage={coverage}
              avoided={avoidedPairs(d.preview)}
              busy={d.busy}
              nameOf={nameLookup(d.roster, d.preview, d.tasks)}
              projectLabel={projectLabelLookup(d.preview, d.tasks)}
              onConfirm={() => void d.confirmPlan()}
              onDiscard={d.discardPreview}
              onRemoveProject={d.removeProject}
              onAddProject={d.addProject}
              onToggleCandidate={(userId, include) =>
                setExcluded((prev) => toggleExcluded(prev, userId, include))
              }
            />
          )}
        </div>
      )}
      {confirmDialog}
    </section>
  );
}
