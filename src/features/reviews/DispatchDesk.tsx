import { useEffect, useMemo, useState } from 'react';
import { Lock, Send, Shuffle, X } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { TASK_STATUS_META } from '../../lib/labels.ts';

/**
 * v6 分派台（DOC-00 §3.1 任务与分派）：一个评审 + 一批专家 → 生成预案 → 人工调整 → 确认。
 * 任务 = 分派给一位专家的若干项目；任务中有项目开评即锁定，锁定任务只能经「更换专家」调整。
 * 重新分派只动未开评的项目：锁定任务里的专家计入每个项目的人数，也计入专家自己的项目数上限。
 */

interface DispatchParams {
  expertsPerProject: number;
  maxProjectsPerExpert: number | null;
}

interface TaskViewRow {
  task: { id: string; status: string; assigneeId: string; projectIds: string[] };
  locked: boolean;
  assignee: { id: string; displayName: string; deptCode: string; industryCode: string } | null;
  projects: Array<{
    projectId: string;
    projectCode: string | null;
    name: string | null;
    started: boolean;
    finished: boolean;
  }>;
  finishedCount: number;
}

interface PreviewResult {
  params: DispatchParams;
  projectIds: string[];
  tasks: Array<{ title: string; assigneeUserId: string; projectIds: string[] }>;
  conflicts: Array<{ projectId: string; userId: string; reasons: string[] }>;
  unfilledProjectIds: string[];
  candidates: Array<{
    userId: string;
    displayName: string;
    deptCode: string;
    industryCode: string;
    lockedProjectCount: number;
  }>;
  projects: Array<{
    projectId: string;
    projectCode: string | null;
    name: string | null;
    lockedAssigneeIds: string[];
  }>;
  lockedTaskIds: string[];
  replacedTaskIds: string[];
}

const errText = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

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
  const [tasks, setTasks] = useState<TaskViewRow[]>([]);
  const [perProject, setPerProject] = useState<number>(savedParams?.expertsPerProject ?? 3);
  const [cap, setCap] = useState<string>(
    savedParams?.maxProjectsPerExpert != null ? String(savedParams.maxProjectsPerExpert) : '',
  );
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  /** 全部在库专家（首次预案时取得），取消勾选的人不参与下一次预案。 */
  const [roster, setRoster] = useState<PreviewResult['candidates']>([]);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [draft, setDraft] = useState<Map<string, string[]>>(new Map());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadTasks = async () => {
    try {
      const res = await apiFetch<{ tasks: TaskViewRow[] }>(
        `/tasks?sourceType=REVIEW&sourceId=${reviewId}&status=OPEN,DONE`,
      );
      setTasks(res.tasks ?? []);
    } catch (err) {
      setMessage({ type: 'err', text: errText(err, '加载任务失败') });
    }
  };

  useEffect(() => {
    void loadTasks();
  }, [reviewId]);

  useEffect(() => {
    if (!savedParams) return;
    setPerProject(savedParams.expertsPerProject);
    setCap(
      savedParams.maxProjectsPerExpert != null ? String(savedParams.maxProjectsPerExpert) : '',
    );
  }, [savedParams?.expertsPerProject, savedParams?.maxProjectsPerExpert]);

  const params = (): DispatchParams => ({
    expertsPerProject: perProject,
    maxProjectsPerExpert: cap.trim() ? Number(cap) : null,
  });

  const runPreview = async (opts?: { useSaved?: boolean }) => {
    setBusy(true);
    setMessage(null);
    try {
      const p = opts?.useSaved && savedParams ? savedParams : params();
      if (opts?.useSaved && savedParams) {
        setPerProject(savedParams.expertsPerProject);
        setCap(
          savedParams.maxProjectsPerExpert != null ? String(savedParams.maxProjectsPerExpert) : '',
        );
      }
      const candidateUserIds =
        roster.length > 0 && excluded.size > 0
          ? roster.map((c) => c.userId).filter((id) => !excluded.has(id))
          : undefined;
      const res = await apiFetch<PreviewResult>('/tasks/dispatch/preview', {
        method: 'POST',
        body: JSON.stringify({
          sourceRef: { type: 'REVIEW', id: reviewId },
          params: p,
          candidateUserIds,
        }),
      });
      setPreview(res);
      if (!candidateUserIds) setRoster(res.candidates);
      setDraft(new Map(res.tasks.map((t) => [t.assigneeUserId, [...t.projectIds]])));
    } catch (err) {
      setMessage({ type: 'err', text: errText(err, '生成分派预案失败') });
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch<{ taskIds: string[]; cancelledTaskCount: number }>(
        '/tasks/dispatch/confirm',
        {
          method: 'POST',
          body: JSON.stringify({
            plan: {
              sourceRef: { type: 'REVIEW', id: reviewId },
              params: preview.params,
              projectIds: preview.projectIds,
              tasks: [...draft.entries()]
                .filter(([, ids]) => ids.length > 0)
                .map(([assigneeUserId, projectIds]) => ({ assigneeUserId, projectIds })),
            },
          }),
        },
      );
      setPreview(null);
      setDraft(new Map());
      setMessage({
        type: 'ok',
        text: `已分派 ${res.taskIds.length} 个任务并通知专家${
          res.cancelledTaskCount ? `，取消 ${res.cancelledTaskCount} 个旧任务` : ''
        }。`,
      });
      await loadTasks();
      onChanged();
    } catch (err) {
      setMessage({ type: 'err', text: errText(err, '确认分派失败') });
    } finally {
      setBusy(false);
    }
  };

  const cancelTask = async (row: TaskViewRow) => {
    const who = row.assignee?.displayName ?? '该专家';
    if (!window.confirm(`取消「${who}」的任务？其中的项目需要重新分派。`)) return;
    setBusy(true);
    setMessage(null);
    try {
      await apiFetch(`/tasks/${row.task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'CANCELLED' }),
      });
      await loadTasks();
      onChanged();
    } catch (err) {
      setMessage({ type: 'err', text: errText(err, '取消任务失败') });
    } finally {
      setBusy(false);
    }
  };

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of roster) m.set(c.userId, c.displayName);
    for (const c of preview?.candidates ?? []) m.set(c.userId, c.displayName);
    for (const t of tasks) if (t.assignee) m.set(t.assignee.id, t.assignee.displayName);
    return (id: string) => m.get(id) ?? id;
  }, [preview, tasks, roster]);

  const projectLabel = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of tasks) {
      for (const p of t.projects) m.set(p.projectId, p.projectCode ?? p.name ?? p.projectId);
    }
    for (const p of preview?.projects ?? []) {
      m.set(p.projectId, p.projectCode ?? p.name ?? p.projectId);
    }
    return (id: string) => m.get(id) ?? id;
  }, [preview, tasks]);

  /** 预案中要回避的「专家:项目」组合；手动加项目时不列出，回避的专家不会被派出。 */
  const avoided = useMemo(
    () => new Set((preview?.conflicts ?? []).map((c) => `${c.userId}:${c.projectId}`)),
    [preview],
  );

  /** 每个范围内项目在预案中的人数（含锁定任务中的专家）。 */
  const coverage = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of preview?.projects ?? []) m.set(p.projectId, p.lockedAssigneeIds.length);
    for (const ids of draft.values()) for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [preview, draft]);

  const shortProjects = (preview?.projects ?? []).filter(
    (p) => (coverage.get(p.projectId) ?? 0) < (preview?.params.expertsPerProject ?? 1),
  );

  const removeFromDraft = (userId: string, projectId: string) =>
    setDraft((prev) => {
      const next = new Map(prev);
      next.set(
        userId,
        (next.get(userId) ?? []).filter((id) => id !== projectId),
      );
      return next;
    });

  const addToDraft = (userId: string, projectId: string) =>
    setDraft((prev) => {
      const next = new Map(prev);
      const list = next.get(userId) ?? [];
      if (!list.includes(projectId)) next.set(userId, [...list, projectId]);
      return next;
    });

  const activeTasks = tasks.filter((t) => t.task.status !== 'CANCELLED');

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

      {message && (
        <div
          className={`mx-4 mt-3 p-2.5 rounded border text-xs ${
            message.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {message.text}
        </div>
      )}

      {activeTasks.length === 0 ? (
        <div className="p-4 text-xs text-slate-400">还没有任务，先生成分派预案。</div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {activeTasks.map((row) => {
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
                {!closed && !row.locked && row.task.status === 'OPEN' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void cancelTask(row)}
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
                onChange={(e) => setPerProject(Math.max(1, Number(e.target.value) || 1))}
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
              disabled={busy}
              onClick={() => void runPreview()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-60"
            >
              <Shuffle className="w-3.5 h-3.5" />
              {activeTasks.length > 0 ? '生成重新分派预案' : '生成分派预案'}
            </button>
            {savedParams && needsDispatchCount > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runPreview({ useSaved: true })}
                className="px-3.5 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-60"
              >
                按上次参数重新分派
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            只分派未开评的项目；已锁定任务里的专家计入每个项目的人数，也计入专家的项目数上限。确认前不会通知任何人。
          </p>

          {preview && (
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
                    onClick={() => void confirm()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
                  >
                    <Send className="w-3.5 h-3.5" /> 确认分派
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreview(null)}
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
                  const addable = preview.projects.filter(
                    (p) =>
                      !ids.includes(p.projectId) &&
                      !p.lockedAssigneeIds.includes(userId) &&
                      !avoided.has(`${userId}:${p.projectId}`),
                  );
                  return (
                    <li key={userId} className="flex flex-wrap items-center gap-2">
                      <span className="w-24 truncate font-medium text-slate-900">
                        {nameOf(userId)}
                      </span>
                      {ids.map((pid) => (
                        <span
                          key={pid}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white"
                        >
                          {projectLabel(pid)}
                          <button
                            type="button"
                            aria-label="移出"
                            onClick={() => removeFromDraft(userId, pid)}
                            className="text-slate-400 hover:text-red-600"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                      {addable.length > 0 && (
                        <select
                          value=""
                          onChange={(e) => e.target.value && addToDraft(userId, e.target.value)}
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
                        onChange={(e) =>
                          setExcluded((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.delete(c.userId);
                            else next.add(c.userId);
                            return next;
                          })
                        }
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
          )}
        </div>
      )}
    </section>
  );
}
