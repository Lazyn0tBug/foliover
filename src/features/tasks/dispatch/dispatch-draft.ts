import type { DispatchPreview, DispatchResult, TaskList } from '../../../api/tasks.ts';

/**
 * 分派台的纯规则（不碰网络与界面，配单测）：参数怎么读、预案草稿怎么改、
 * 人数够不够、哪些项目还能手动加给某位专家、确认时提交什么。
 * 草稿是「专家 → 项目 id 列表」；所有改动都返回新对象，不改原对象。
 */

export type DispatchParams = DispatchPreview['params'];
export type DispatchDraft = Map<string, string[]>;
export type TaskViewRow = TaskList['tasks'][number];
type Candidate = DispatchPreview['candidates'][number];
type PreviewProject = DispatchPreview['projects'][number];

/** 表单里的「每位专家最多项目数」：空表示不限 */
export const capText = (params: Pick<DispatchParams, 'maxProjectsPerExpert'>) =>
  params.maxProjectsPerExpert != null ? String(params.maxProjectsPerExpert) : '';

/** 从表单读参数；上限留空（或只有空白）为不限 */
export function paramsFromForm(perProject: number, cap: string): DispatchParams {
  return { expertsPerProject: perProject, maxProjectsPerExpert: cap.trim() ? Number(cap) : null };
}

/** 每个项目专家数输入：至少 1，非数字按 1 */
export const clampPerProject = (raw: string) => Math.max(1, Number(raw) || 1);

/**
 * 预案的候选专家：第一次（还没取到名单）或没有取消勾选任何人时不限定，由服务端取全部在库专家；
 * 否则只用勾选的人。
 */
export function candidateIdsForPreview(
  roster: readonly Pick<Candidate, 'userId'>[],
  excluded: ReadonlySet<string>,
): string[] | undefined {
  if (roster.length === 0 || excluded.size === 0) return undefined;
  return roster.map((c) => c.userId).filter((id) => !excluded.has(id));
}

/** 预案 → 可编辑的草稿 */
export function draftFromPreview(preview: Pick<DispatchPreview, 'tasks'>): DispatchDraft {
  return new Map(preview.tasks.map((t) => [t.assigneeUserId, [...t.projectIds]]));
}

/** 草稿 → 确认分派提交的计划；被移空的专家不生成任务 */
export function planFromDraft(
  reviewId: string,
  preview: Pick<DispatchPreview, 'params' | 'projectIds'>,
  draft: DispatchDraft,
) {
  return {
    sourceRef: { type: 'REVIEW' as const, id: reviewId },
    params: preview.params,
    projectIds: preview.projectIds,
    tasks: [...draft.entries()]
      .filter(([, ids]) => ids.length > 0)
      .map(([assigneeUserId, projectIds]) => ({ assigneeUserId, projectIds })),
  };
}

/** 确认分派后的提示 */
export function confirmedMessage(
  res: Pick<DispatchResult, 'taskIds' | 'cancelledTaskCount'>,
): string {
  return `已分派 ${res.taskIds.length} 个任务并通知专家${
    res.cancelledTaskCount ? `，取消 ${res.cancelledTaskCount} 个旧任务` : ''
  }。`;
}

export function removeFromDraft(
  draft: DispatchDraft,
  userId: string,
  projectId: string,
): DispatchDraft {
  const next = new Map(draft);
  next.set(
    userId,
    (next.get(userId) ?? []).filter((id) => id !== projectId),
  );
  return next;
}

export function addToDraft(draft: DispatchDraft, userId: string, projectId: string): DispatchDraft {
  const next = new Map(draft);
  const list = next.get(userId) ?? [];
  if (!list.includes(projectId)) next.set(userId, [...list, projectId]);
  return next;
}

/** 取消勾选（include=false）的候选专家不参与下一次预案 */
export function toggleExcluded(
  excluded: ReadonlySet<string>,
  userId: string,
  include: boolean,
): Set<string> {
  const next = new Set(excluded);
  if (include) next.delete(userId);
  else next.add(userId);
  return next;
}

/** 预案中要回避的「专家:项目」组合；手动加项目时不列出，回避的专家不会被派出。 */
export function avoidedPairs(preview: Pick<DispatchPreview, 'conflicts'> | null): Set<string> {
  return new Set((preview?.conflicts ?? []).map((c) => `${c.userId}:${c.projectId}`));
}

/** 每个范围内项目在草稿中的人数（含锁定任务中的专家）。 */
export function coverage(
  preview: Pick<DispatchPreview, 'projects'> | null,
  draft: DispatchDraft,
): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of preview?.projects ?? []) m.set(p.projectId, p.lockedAssigneeIds.length);
  for (const ids of draft.values()) for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
  return m;
}

/** 人数不足的项目 */
export function shortProjects(
  preview: Pick<DispatchPreview, 'projects' | 'params'> | null,
  cov: ReadonlyMap<string, number>,
): PreviewProject[] {
  return (preview?.projects ?? []).filter(
    (p) => (cov.get(p.projectId) ?? 0) < (preview?.params.expertsPerProject ?? 1),
  );
}

/**
 * 还能手动加给某位专家的项目：不在他的草稿里、他不在该项目的锁定任务里、
 * 也不是要回避的组合。
 */
export function addableProjects(
  projects: readonly PreviewProject[],
  userId: string,
  draftIds: readonly string[],
  avoided: ReadonlySet<string>,
): PreviewProject[] {
  return projects.filter(
    (p) =>
      !draftIds.includes(p.projectId) &&
      !p.lockedAssigneeIds.includes(userId) &&
      !avoided.has(`${userId}:${p.projectId}`),
  );
}

/** 专家显示名：候选名单、预案候选、已有任务里能找到的都用上，找不到显示 id */
export function nameLookup(
  roster: readonly Pick<Candidate, 'userId' | 'displayName'>[],
  preview: Pick<DispatchPreview, 'candidates'> | null,
  tasks: readonly TaskViewRow[],
): (id: string) => string {
  const m = new Map<string, string>();
  for (const c of roster) m.set(c.userId, c.displayName);
  for (const c of preview?.candidates ?? []) m.set(c.userId, c.displayName);
  for (const t of tasks) if (t.assignee) m.set(t.assignee.id, t.assignee.displayName);
  return (id: string) => m.get(id) ?? id;
}

/** 项目显示名：编号，其次名称，最后 id */
export function projectLabelLookup(
  preview: Pick<DispatchPreview, 'projects'> | null,
  tasks: readonly TaskViewRow[],
): (id: string) => string {
  const m = new Map<string, string>();
  for (const t of tasks) {
    for (const p of t.projects) m.set(p.projectId, p.projectCode ?? p.name ?? p.projectId);
  }
  for (const p of preview?.projects ?? []) {
    m.set(p.projectId, p.projectCode ?? p.name ?? p.projectId);
  }
  return (id: string) => m.get(id) ?? id;
}

/** 列表里显示的任务：已取消的不显示 */
export const activeTasks = (tasks: readonly TaskViewRow[]) =>
  tasks.filter((t) => t.task.status !== 'CANCELLED');

/** 能否在分派台取消：评审未关闭、任务未锁定、仍在进行 */
export const canCancelTask = (row: TaskViewRow, closed: boolean) =>
  !closed && !row.locked && row.task.status === 'OPEN';
