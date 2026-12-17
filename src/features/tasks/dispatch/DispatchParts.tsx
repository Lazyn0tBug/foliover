import { Lock, Send, X } from 'lucide-react';
import type { DispatchPreview } from '../../../api/tasks.ts';
import { TASK_STATUS_META } from '../../../lib/labels.ts';
import {
  addableProjects,
  canCancelTask,
  type DispatchDraft,
  type TaskViewRow,
} from './dispatch-draft.ts';

/** 本评审的任务列表（已取消的不传进来） */
export function DispatchTaskList({
  tasks,
  closed,
  busy,
  onCancel,
}: {
  tasks: TaskViewRow[];
  closed: boolean;
  busy: boolean;
  onCancel: (row: TaskViewRow) => void;
}) {
  return (
    <>
      {tasks.length === 0 ? (
        <div className="p-4 text-xs text-slate-400">还没有任务，先生成分派预案。</div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {tasks.map((row) => {
            const meta = TASK_STATUS_META[row.task.status];
            return (
              <li
                key={row.task.id}
                className="px-4 py-2.5 flex flex-wrap items-center gap-3 text-xs"
              >
                <span className="font-medium text-slate-900 w-24 truncate">
                  {row.assignee?.displayName ?? row.task.assigneeId}
                </span>
                <span className={`${meta?.tone ?? ''} w-14`}>{meta?.label ?? row.task.status}</span>
                {row.locked && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                    <Lock className="w-3 h-3" /> 已锁定
                  </span>
                )}
                <span className="flex-1 min-w-0 text-slate-600">
                  {row.projects.map((p) => p.projectCode ?? p.name).join('、')}
                  <span className="text-slate-400 ml-2 tabular-nums">
                    （{row.finishedCount}/{row.projects.length} 已出结果）
                  </span>
                </span>
                {canCancelTask(row, closed) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onCancel(row)}
                    className="text-[11px] text-slate-500 hover:text-red-600"
                  >
                    取消任务
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** 分派预案：人数不足提示、按专家编辑草稿、候选专家勾选 */
export function DispatchPreviewPanel({
  preview,
  draft,
  roster,
  excluded,
  shortProjects,
  coverage,
  avoided,
  busy,
  nameOf,
  projectLabel,
  onConfirm,
  onDiscard,
  onRemoveProject,
  onAddProject,
  onToggleCandidate,
}: {
  preview: DispatchPreview;
  draft: DispatchDraft;
  roster: DispatchPreview['candidates'];
  excluded: ReadonlySet<string>;
  shortProjects: DispatchPreview['projects'];
  coverage: ReadonlyMap<string, number>;
  avoided: ReadonlySet<string>;
  busy: boolean;
  nameOf: (userId: string) => string;
  projectLabel: (projectId: string) => string;
  onConfirm: () => void;
  onDiscard: () => void;
  onRemoveProject: (userId: string, projectId: string) => void;
  onAddProject: (userId: string, projectId: string) => void;
  onToggleCandidate: (userId: string, include: boolean) => void;
}) {
  return (
    <div className="space-y-3 border border-blue-200 rounded-lg p-3 bg-blue-50/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-slate-800">
          预案：{preview.projectIds.length} 个项目，{draft.size} 位专家承办
          {preview.replacedTaskIds.length > 0 &&
            `，将调整 ${preview.replacedTaskIds.length} 个未锁定的旧任务`}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
          >
            <Send className="w-3.5 h-3.5" /> 确认分派
          </button>
          <button
            type="button"
            onClick={onDiscard}
            className="px-3 py-1.5 rounded-md border border-slate-300 text-slate-700"
          >
            放弃
          </button>
        </div>
      </div>

      {shortProjects.length > 0 && (
        <div className="p-2 rounded border border-amber-200 bg-amber-50 text-amber-800">
          人数不足的项目：
          {shortProjects
            .map(
              (p) =>
                `${p.projectCode ?? p.name}（${coverage.get(p.projectId) ?? 0}/${preview.params.expertsPerProject}）`,
            )
            .join('、')}
          。可放宽上限、增加候选专家，或手动调整。
        </div>
      )}

      <ul className="space-y-1.5">
        {[...draft.entries()].map(([userId, ids]) => {
          const addable = addableProjects(preview.projects, userId, ids, avoided);
          return (
            <li key={userId} className="flex flex-wrap items-center gap-2">
              <span className="w-24 truncate font-medium text-slate-900">{nameOf(userId)}</span>
              {ids.map((pid) => (
                <span
                  key={pid}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white"
                >
                  {projectLabel(pid)}
                  <button
                    type="button"
                    aria-label="移出"
                    onClick={() => onRemoveProject(userId, pid)}
                    className="text-slate-400 hover:text-red-600"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {addable.length > 0 && (
                <select
                  value=""
                  onChange={(e) => e.target.value && onAddProject(userId, e.target.value)}
                  className="rounded border border-slate-300 px-1.5 py-0.5 bg-white"
                >
                  <option value="">+ 加项目</option>
                  {addable.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.projectCode ?? p.name}
                    </option>
                  ))}
                </select>
              )}
            </li>
          );
        })}
      </ul>

      <details>
        <summary className="cursor-pointer text-slate-600">
          候选专家（{roster.length - excluded.size}/{roster.length}
          ，取消勾选后重新生成预案）
        </summary>
        <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5">
          {roster.map((c) => (
            <label key={c.userId} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={!excluded.has(c.userId)}
                onChange={(e) => onToggleCandidate(c.userId, e.target.checked)}
              />
              <span className="truncate">{c.displayName}</span>
              {c.lockedProjectCount > 0 && (
                <span className="text-[11px] text-slate-400 tabular-nums">
                  已占 {c.lockedProjectCount}
                </span>
              )}
            </label>
          ))}
        </div>
      </details>
    </div>
  );
}
