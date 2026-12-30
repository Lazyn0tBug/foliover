import { DomainError } from '../../common/errors.ts';
import {
  ALL_AVOIDANCE_REASONS,
  describeAvoidance,
  evaluateAvoidance,
  type AvoidancePerson,
  type AvoidanceProject,
  type AvoidanceReason,
} from './avoidance.ts';
import type {
  DispatchConflict,
  DispatchParams,
  ReviewAssignment,
  ReviewAssignmentStatus,
} from './types.ts';

/**
 * 分派（DOC-02 §8.3）：若干项目 + 若干候选承办人 + 任务类型参数 → 分派预案。
 *
 * - 逐对评估“项目 × 候选人”的回避规则，得到冲突明细；
 * - 在不冲突的前提下为每个项目选够人数，预案内尽量平均、不超过每人项目上限；
 * - 同一承办人分到的项目合成他的一个任务。
 *
 * 重新分派时，已锁定任务保持不变：它们的承办人计入对应项目的人数（只补差额），
 * 也计入该承办人的项目数（已排满的人不再被排到）。系统不统计其他评审的在办负荷。
 */

export const MAX_EXPERTS_PER_PROJECT = 20;

export function normalizeDispatchParams(raw: {
  expertsPerProject?: unknown;
  maxProjectsPerExpert?: unknown;
}): DispatchParams {
  const perProject = Number(raw.expertsPerProject);
  if (!Number.isInteger(perProject) || perProject < 1 || perProject > MAX_EXPERTS_PER_PROJECT) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `每个项目的专家人数须为 1 到 ${MAX_EXPERTS_PER_PROJECT} 之间的整数`,
    );
  }
  const capRaw = raw.maxProjectsPerExpert;
  if (capRaw === undefined || capRaw === null || capRaw === '') {
    return { expertsPerProject: perProject, maxProjectsPerExpert: null };
  }
  const cap = Number(capRaw);
  if (!Number.isInteger(cap) || cap < 1) {
    throw new DomainError('VALIDATION_ERROR', '每位专家的项目上限须为正整数，不限则留空');
  }
  return { expertsPerProject: perProject, maxProjectsPerExpert: cap };
}

/** 参与分派的项目。lockedAssigneeIds 是已锁定任务中已包含该项目的承办人。 */
export interface DispatchProject {
  id: string;
  avoidance: AvoidanceProject;
  memberIds: ReadonlySet<string>;
  lockedAssigneeIds: readonly string[];
}

export interface DispatchCandidate extends AvoidancePerson {}

export interface DispatchDraft {
  tasks: Array<{ assigneeUserId: string; projectIds: string[] }>;
  conflicts: DispatchConflict[];
  unfilledProjectIds: string[];
}

export function planDispatch(input: {
  projects: readonly DispatchProject[];
  candidates: readonly DispatchCandidate[];
  params: DispatchParams;
  /** 已锁定任务带来的项目数（按承办人），计入每人上限。 */
  lockedLoads?: ReadonlyMap<string, number>;
  reasons?: readonly AvoidanceReason[];
  /** 组织评审的业务管理员 id（兼任冲突检查用） */
  organizerId?: string | null;
}): DispatchDraft {
  const { projects, params } = input;
  const reasons = input.reasons ?? ALL_AVOIDANCE_REASONS;
  const candidates = dedupeById(input.candidates);
  const order = new Map(candidates.map((c, i) => [c.id, i]));
  const load = new Map(candidates.map((c) => [c.id, input.lockedLoads?.get(c.id) ?? 0]));
  const cap = params.maxProjectsPerExpert ?? Number.POSITIVE_INFINITY;

  const conflicts: DispatchConflict[] = [];
  const eligible = new Map<string, DispatchCandidate[]>();
  for (const project of projects) {
    const locked = new Set(project.lockedAssigneeIds);
    const ok: DispatchCandidate[] = [];
    for (const c of candidates) {
      if (locked.has(c.id)) continue;
      const hits = evaluateAvoidance(
        c,
        project.avoidance,
        { projectMemberIds: project.memberIds, organizerId: input.organizerId },
        reasons,
      );
      if (hits.length > 0) conflicts.push({ projectId: project.id, userId: c.id, reasons: hits });
      else ok.push(c);
    }
    eligible.set(project.id, ok);
  }

  // 可选人最少的项目先排，避免它们的少数可选人被别的项目先占满。
  const projectOrder = projects
    .map((p, i) => ({ p, i }))
    .sort((a, b) => eligible.get(a.p.id)!.length - eligible.get(b.p.id)!.length || a.i - b.i)
    .map((x) => x.p);

  const assigned = new Map<string, Set<string>>();
  const unfilled = new Set<string>();
  for (const project of projectOrder) {
    const need = Math.max(0, params.expertsPerProject - new Set(project.lockedAssigneeIds).size);
    if (need === 0) continue;
    const picks = eligible
      .get(project.id)!
      .filter((c) => load.get(c.id)! < cap)
      .sort((a, b) => load.get(a.id)! - load.get(b.id)! || order.get(a.id)! - order.get(b.id)!)
      .slice(0, need);
    for (const c of picks) {
      load.set(c.id, load.get(c.id)! + 1);
      if (!assigned.has(c.id)) assigned.set(c.id, new Set());
      assigned.get(c.id)!.add(project.id);
    }
    if (picks.length < need) unfilled.add(project.id);
  }

  const projectIndex = new Map(projects.map((p, i) => [p.id, i]));
  const tasks = candidates
    .filter((c) => assigned.has(c.id))
    .map((c) => ({
      assigneeUserId: c.id,
      projectIds: [...assigned.get(c.id)!].sort(
        (a, b) => projectIndex.get(a)! - projectIndex.get(b)!,
      ),
    }));

  return {
    tasks,
    conflicts,
    unfilledProjectIds: projects.filter((p) => unfilled.has(p.id)).map((p) => p.id),
  };
}

/**
 * 确认前校验人工调整后的预案：项目须在可分派范围内，承办人不能与已锁定任务重复，
 * 每一对都要重新通过回避规则（命中即整体拒绝，返回冲突明细）。同一承办人的多行合并。
 *
 * 传入 limits 时再校验人数与上限（人工调整也不能突破）：
 * - 每个项目的专家（保留不动的承办人 + 预案）不超过 expertsPerProject；人数不足允许，由预览列出；
 * - 每位承办人的项目数（保留不动的占用 keptLoads + 预案）不超过 maxProjectsPerExpert。
 */
export function validateDispatchTasks<
  T extends { assigneeUserId: string; projectIds: string[] },
>(input: {
  tasks: readonly T[];
  projects: ReadonlyMap<string, DispatchProject>;
  people: ReadonlyMap<string, AvoidancePerson & { displayName?: string }>;
  reasons?: readonly AvoidanceReason[];
  organizerId?: string | null;
  limits?: DispatchLimits;
}): Array<T & { projectIds: string[] }> {
  const reasons = input.reasons ?? ALL_AVOIDANCE_REASONS;
  const merged = new Map<string, T & { projectIds: string[] }>();
  for (const task of input.tasks) {
    const userId = String(task.assigneeUserId).trim();
    if (!input.people.has(userId)) {
      throw new DomainError('VALIDATION_ERROR', `承办人不在可选专家中：${userId}`);
    }
    const target = merged.get(userId) ?? { ...task, assigneeUserId: userId, projectIds: [] };
    for (const raw of task.projectIds) {
      const projectId = String(raw).trim();
      if (!target.projectIds.includes(projectId)) target.projectIds.push(projectId);
    }
    merged.set(userId, target);
  }

  const conflicts: DispatchConflict[] = [];
  for (const task of merged.values()) {
    const person = input.people.get(task.assigneeUserId)!;
    for (const projectId of task.projectIds) {
      const project = input.projects.get(projectId);
      if (!project) {
        throw new DomainError('VALIDATION_ERROR', `项目不在本次可分派范围内：${projectId}`);
      }
      if (project.lockedAssigneeIds.includes(person.id)) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `「${person.displayName ?? person.id}」已在锁定的任务中承办该项目，不能重复分派`,
        );
      }
      const hits = evaluateAvoidance(
        person,
        project.avoidance,
        { projectMemberIds: project.memberIds, organizerId: input.organizerId },
        reasons,
      );
      if (hits.length > 0) conflicts.push({ projectId, userId: person.id, reasons: hits });
    }
  }
  if (conflicts.length > 0) {
    const first = conflicts[0]!;
    const who = input.people.get(first.userId)?.displayName ?? first.userId;
    throw new DomainError(
      'AVOIDANCE_CONFLICT',
      `预案中有 ${conflicts.length} 处回避冲突，例如「${who}」与项目${describeAvoidance(first.reasons)}`,
      409,
      { conflicts },
    );
  }
  const result = [...merged.values()].filter((t) => t.projectIds.length > 0);
  if (input.limits) assertDispatchLimits(result, input.projects, input.people, input.limits);
  return result;
}

/** 人数与上限校验的输入：参数，以及这次预案之外保留不动的占用。 */
export interface DispatchLimits {
  params: DispatchParams;
  /** 每位承办人在本评审中保留不动的项目数（锁定任务 + 范围外项目）。 */
  keptLoads: ReadonlyMap<string, number>;
  /** 每个项目保留不动的承办人数；不传时取项目的 lockedAssigneeIds。 */
  keptAssigneeCounts?: ReadonlyMap<string, number>;
}

function assertDispatchLimits(
  tasks: ReadonlyArray<{ assigneeUserId: string; projectIds: string[] }>,
  projects: ReadonlyMap<string, DispatchProject>,
  people: ReadonlyMap<string, { displayName?: string }>,
  limits: DispatchLimits,
): void {
  const { expertsPerProject, maxProjectsPerExpert } = limits.params;
  const perProject = new Map<string, number>();
  for (const t of tasks) {
    for (const id of t.projectIds) perProject.set(id, (perProject.get(id) ?? 0) + 1);
  }
  const overstaffed: Array<{ projectId: string; count: number; limit: number }> = [];
  for (const [projectId, n] of perProject) {
    const kept =
      limits.keptAssigneeCounts?.get(projectId) ??
      projects.get(projectId)?.lockedAssigneeIds.length ??
      0;
    if (kept + n > expertsPerProject) {
      overstaffed.push({ projectId, count: kept + n, limit: expertsPerProject });
    }
  }
  const overloaded: Array<{ userId: string; count: number; limit: number }> = [];
  if (maxProjectsPerExpert !== null) {
    for (const t of tasks) {
      const count = (limits.keptLoads.get(t.assigneeUserId) ?? 0) + t.projectIds.length;
      if (count > maxProjectsPerExpert) {
        overloaded.push({ userId: t.assigneeUserId, count, limit: maxProjectsPerExpert });
      }
    }
  }
  if (overstaffed.length === 0 && overloaded.length === 0) return;
  const parts: string[] = [];
  if (overloaded.length > 0) {
    const first = overloaded[0]!;
    const who = people.get(first.userId)?.displayName ?? first.userId;
    parts.push(
      `${overloaded.length} 位专家超出每人上限，例如「${who}」将承办 ${first.count} 个项目（上限 ${first.limit}）`,
    );
  }
  if (overstaffed.length > 0) {
    parts.push(`${overstaffed.length} 个项目的专家超过每个项目 ${expertsPerProject} 位的要求`);
  }
  throw new DomainError('VALIDATION_ERROR', `${parts.join('；')}`, 400, {
    overloaded,
    overstaffed,
  });
}

/** 任务状态投影：取消的任务保持取消；全部项目的工作进入终态为 DONE，否则 OPEN。 */
export function projectTaskStatus(
  current: ReviewAssignmentStatus,
  projectsFinished: readonly boolean[],
): ReviewAssignmentStatus {
  if (current === 'CANCELLED') return 'CANCELLED';
  return projectsFinished.length > 0 && projectsFinished.every(Boolean) ? 'DONE' : 'OPEN';
}

/** 任务锁定：任务内任一项目的工作已经开始。 */
export function isTaskLocked(
  task: Pick<ReviewAssignment, 'projectIds'>,
  startedProjectIds: ReadonlySet<string>,
): boolean {
  return task.projectIds.some((id) => startedProjectIds.has(id));
}

/** 调整任务（改项目、取消）前的检查。 */
export function assertTaskAdjustable(
  task: Pick<ReviewAssignment, 'status'>,
  locked: boolean,
): void {
  if (task.status === 'CANCELLED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '任务已取消，不能再调整');
  }
  if (locked) {
    throw new DomainError('TASK_LOCKED', '任务内已有项目开评，任务已锁定，不能调整承办人与项目');
  }
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}
