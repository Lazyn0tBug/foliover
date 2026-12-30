import { assertReviewNotClosed } from '../../../domain/src/review/reviews.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { UserRecord } from '../../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import {
  assertTaskAdjustable,
  isTaskLocked,
  projectTaskStatus,
  validateDispatchTasks,
  type DispatchProject,
} from '../../../domain/src/review/assignments/dispatch.ts';
import type {
  ReviewAssignment,
  ReviewAssignmentStatus,
} from '../../../domain/src/review/assignments/types.ts';
import type { QueryInput, ReqBody, UseCaseContext } from '../context.ts';
import {
  listActiveReviewTasks,
  loadReviewItemStates,
  startedProjectIds,
  type ReviewItemState,
} from './review-tasks.ts';
import { actorRoleOf, can } from '../../../domain/src/common/permissions.ts';
import { reasonsForReviewMode } from '../../../domain/src/review/assignments/avoidance.ts';
import { loadItemRule } from '../review-rule.ts';
import { assertReviewBizAdminNoConflict } from '../role-conflicts.ts';
import { uniqueIds } from '../review-shared.ts';

/**
 * 通用任务与分派（DOC-02 §3.3 评审分派、§8.3）。
 *
 * 分派按任务类型进行；目前只有评审任务：来源是一次评审，项目是评审里的项目，
 * 锁定与完成由评审项是否开评、是否进入终态决定（见 review-tasks.ts）。
 */

const TASK_STATUSES: ReadonlySet<string> = new Set(['OPEN', 'DONE', 'CANCELLED']);

function isBizAdmin(actor: UserRecord): boolean {
  return can(actor, 'TASK_MANAGE');
}

// ---------------------------------------------------------------------------
// 任务视图
// ---------------------------------------------------------------------------

export interface TaskProjectView {
  projectId: string;
  projectCode: string | null;
  name: string | null;
  itemId: string | null;
  itemStatus: string | null;
  started: boolean;
  finished: boolean;
  currentExecution: {
    id: string;
    depth: number;
    lifecycleStatus: string;
    outcome: string | null;
  } | null;
  /** 承办人在当前执行中的状态：是否仍是有效专家、评分是否已提交。 */
  assigneeInCurrentExecution: boolean;
  assigneeSubmissionStatus: string | null;
}

export interface TaskView {
  task: ReviewAssignment;
  locked: boolean;
  assignee: { id: string; displayName: string; deptCode: string; industryCode: string } | null;
  source: { type: 'REVIEW'; id: string; code: string; title: string; status: string } | null;
  projects: TaskProjectView[];
  finishedCount: number;
}

/**
 * 组装任务视图。B 组：查询次数按“评审数 + 固定几次批量查询”计，不随任务、项目数量增长；
 * 此前每个任务、每个项目各查一次，80 个项目的任务列表要 300 多次查询。
 */
export async function buildTaskViews(
  repos: RepositoryBundle,
  tasks: ReviewAssignment[],
): Promise<TaskView[]> {
  if (tasks.length === 0) return [];
  const reviewIds = [...new Set(tasks.map((t) => t.sourceId))];
  const allProjectIds = [...new Set(tasks.flatMap((t) => t.projectIds))];

  const [reviewList, stateList, userList, projectList] = await Promise.all([
    repos.reviews.findReviewsByIds(reviewIds),
    Promise.all(reviewIds.map((id) => loadReviewItemStates(repos, id))),
    repos.users.findUsersByIds([...new Set(tasks.map((t) => t.assigneeId))]),
    repos.projects.findProjectsByIds(allProjectIds),
  ]);
  const reviews = new Map(reviewList.map((r) => [r.id, r]));
  const statesByReview = new Map(reviewIds.map((id, i) => [id, stateList[i]!]));
  const users = new Map(userList.map((u) => [u.id, u]));
  const projects = new Map(projectList.map((p) => [p.id, p]));

  // 各评审项的当前执行节点，批量取指派与评分，按“执行节点:专家”索引。
  const currentExecutionIds = [...statesByReview.values()].flatMap((states) =>
    [...states.values()]
      .map((s) => s.activity.currentExecutionId)
      .filter((id): id is string => Boolean(id)),
  );
  const [assignments, submissions] = await Promise.all([
    repos.executions.listActiveAssignmentsByExecutionIds(currentExecutionIds),
    repos.executions.listSubmissionsByExecutionIds(currentExecutionIds),
  ]);
  const pairKey = (executionId: string, userId: string) => `${executionId}:${userId}`;
  const activeAssignments = new Set(assignments.map((a) => pairKey(a.executionId, a.userId)));
  const submitted = new Set(submissions.map((s) => pairKey(s.executionId, s.expertId)));

  return tasks.map((task): TaskView => {
    const review = reviews.get(task.sourceId);
    const states = statesByReview.get(task.sourceId)!;
    const user = users.get(task.assigneeId);

    const projectViews = task.projectIds.map((projectId): TaskProjectView => {
      const p = projects.get(projectId);
      const state = states.get(projectId);
      const current = state?.executions.find((e) => e.id === state.activity.currentExecutionId);
      const key = current ? pairKey(current.id, task.assigneeId) : null;
      const inCurrent = key ? activeAssignments.has(key) : false;
      return {
        projectId,
        projectCode: p?.projectCode ?? null,
        name: p?.name ?? null,
        itemId: state?.activity.id ?? null,
        itemStatus: state?.activity.status ?? null,
        started: state?.started ?? false,
        finished: state?.finished ?? false,
        currentExecution: current
          ? {
              id: current.id,
              depth: current.depth,
              lifecycleStatus: current.lifecycleStatus,
              outcome: current.outcome ?? null,
            }
          : null,
        assigneeInCurrentExecution: inCurrent,
        // 与此前一致：只有仍在当前执行中的承办人才报告评分状态。
        assigneeSubmissionStatus: inCurrent && submitted.has(key!) ? 'SUBMITTED' : null,
      };
    });

    return {
      task,
      locked: task.status !== 'CANCELLED' && isTaskLocked(task, startedProjectIds(states)),
      assignee: user
        ? {
            id: user.id,
            displayName: user.displayName,
            deptCode: user.deptCode,
            industryCode: user.industryCode,
          }
        : null,
      source: review
        ? {
            type: 'REVIEW',
            id: review.id,
            code: review.reviewCode,
            title: review.title,
            status: review.status,
          }
        : null,
      projects: projectViews,
      finishedCount: projectViews.filter((p) => p.finished).length,
    };
  });
}

async function loadVisibleTask(ctx: UseCaseContext, taskId: string): Promise<ReviewAssignment> {
  const task = await ctx.repos.reviewAssignments.findTaskById(taskId);
  if (!task || (!isBizAdmin(ctx.actor) && task.assigneeId !== ctx.actor.id)) {
    throw new DomainError('NOT_FOUND', '任务不存在');
  }
  return task;
}

// ---------------------------------------------------------------------------
// 任务查询与调整
// ---------------------------------------------------------------------------

/** 任务列表：业务管理员可按条件看全部；其他人只看自己承办的任务。 */
export async function listTasks(ctx: UseCaseContext, input: { query: QueryInput<'listTasks'> }) {
  const { repos, actor } = ctx;
  const q = input.query;
  const statuses = (q.status ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  for (const s of statuses) {
    if (!TASK_STATUSES.has(s)) throw new DomainError('VALIDATION_ERROR', `无效的任务状态：${s}`);
  }
  if (q.taskType && q.taskType.toUpperCase() !== 'REVIEW') {
    throw new DomainError('VALIDATION_ERROR', `无效的任务类型：${q.taskType}`);
  }
  if (q.sourceType && q.sourceType.toUpperCase() !== 'REVIEW') {
    throw new DomainError('VALIDATION_ERROR', `无效的任务来源类型：${q.sourceType}`);
  }
  const onlyMine = !isBizAdmin(actor) || q.mine === true;
  const tasks = await repos.reviewAssignments.listTasks({
    taskType: q.taskType ? 'REVIEW' : undefined,
    sourceType: q.sourceType || q.sourceId ? 'REVIEW' : undefined,
    sourceId: q.sourceId || undefined,
    assigneeId: onlyMine ? actor.id : q.assigneeId || undefined,
    statuses: statuses.length ? (statuses as ReviewAssignmentStatus[]) : undefined,
  });
  return { tasks: await buildTaskViews(repos, tasks) };
}

export async function getTask(ctx: UseCaseContext, input: { taskId: string }) {
  const task = await loadVisibleTask(ctx, String(input.taskId));
  const [view] = await buildTaskViews(ctx.repos, [task]);
  return view!;
}

/** 修改任务标题，或取消任务（已锁定的任务不能取消）。 */
export async function updateTask(
  ctx: UseCaseContext,
  input: { taskId: string; body: ReqBody<'updateTask'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const taskId = String(input.taskId);
  const body = input.body;
  const title = body.title !== undefined ? body.title.trim() : undefined;
  if (title !== undefined && (!title || title.length > 128)) {
    throw new DomainError('VALIDATION_ERROR', '任务标题长度必须在 1~128 字符之间');
  }

  await repos.runInTx(async (tx) => {
    const task = await tx.reviewAssignments.findTaskById(taskId);
    if (!task) throw new DomainError('NOT_FOUND', '任务不存在');
    if (body.status === 'CANCELLED') {
      const states = await loadReviewItemStates(tx, task.sourceId);
      assertTaskAdjustable(task, isTaskLocked(task, startedProjectIds(states)));
    } else if (task.status === 'CANCELLED') {
      throw new DomainError('INVALID_STATE_TRANSITION', '任务已取消，不能再修改');
    }
    await tx.reviewAssignments.updateTask(taskId, { title, status: body.status });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: body.status === 'CANCELLED' ? 'TASK_CANCELLED' : 'TASK_UPDATED',
      targetType: 'TASK',
      targetId: taskId,
      diffSnapshot: { title: title ?? task.title, status: body.status ?? task.status },
      clientIp,
    });
  });

  return getTask(ctx, { taskId });
}

/** 调整任务内的项目：任务未锁定，项目须在评审中且尚未开评，每个项目重新校验回避。 */
export async function setTaskProjects(
  ctx: UseCaseContext,
  input: { taskId: string; body: ReqBody<'setTaskProjects'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const taskId = String(input.taskId);
  const projectIds = uniqueIds(input.body.projectIds);

  await repos.runInTx(async (tx) => {
    const task = await tx.reviewAssignments.findTaskById(taskId);
    if (!task) throw new DomainError('NOT_FOUND', '任务不存在');
    const review = (await tx.reviews.findReviewByIdForUpdate(task.sourceId))!;
    assertReviewNotClosed(review);
    await assertReviewBizAdminNoConflict(tx, actor, review);
    const rule = await loadItemRule(tx, review);
    const states = await loadReviewItemStates(tx, review.id);
    assertTaskAdjustable(task, isTaskLocked(task, startedProjectIds(states)));
    if (projectIds.length === 0) {
      throw new DomainError('VALIDATION_ERROR', '任务至少包含一个项目；不再需要请取消任务');
    }

    const otherTasks = (await listActiveReviewTasks(tx, review.id)).filter((t) => t.id !== taskId);
    const scope = await buildDispatchProjects(tx, states, otherTasks, projectIds, {
      allowStarted: false,
    });
    const assignee = await tx.users.findUserById(task.assigneeId);
    if (!assignee) throw new DomainError('NOT_FOUND', '承办人不存在');
    for (const t of otherTasks) {
      if (t.assigneeId !== task.assigneeId) continue;
      const dup = projectIds.find((id) => t.projectIds.includes(id));
      if (dup) {
        throw new DomainError('VALIDATION_ERROR', '该承办人的另一个任务已包含所选项目');
      }
    }
    // 评审记有分派参数时，按同一人数与上限校验：其他任务的占用计入。
    const limits = review.dispatchParams
      ? {
          params: review.dispatchParams,
          keptLoads: new Map([
            [
              task.assigneeId,
              otherTasks
                .filter((t) => t.assigneeId === task.assigneeId)
                .reduce((n, t) => n + t.projectIds.length, 0),
            ],
          ]),
          keptAssigneeCounts: new Map(
            scope.map((p) => [
              p.id,
              p.lockedAssigneeIds.filter((id) => id !== task.assigneeId).length,
            ]),
          ),
        }
      : undefined;
    validateDispatchTasks({
      tasks: [{ assigneeUserId: task.assigneeId, projectIds }],
      projects: new Map(scope.map((p) => [p.id, { ...p, lockedAssigneeIds: [] }])),
      people: new Map([[assignee.id, assignee]]),
      reasons: reasonsForReviewMode(rule.reviewMode),
      organizerId: review.createdBy,
      limits,
    });

    await tx.reviewAssignments.setTaskProjects(taskId, projectIds);
    const next = projectTaskStatus(
      task.status,
      projectIds.map((id) => states.get(id)?.finished ?? false),
    );
    if (next !== task.status) await tx.reviewAssignments.updateTask(taskId, { status: next });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'TASK_PROJECTS_SET',
      targetType: 'TASK',
      targetId: taskId,
      diffSnapshot: { before: task.projectIds, after: projectIds },
      clientIp,
    });
  });

  return getTask(ctx, { taskId });
}

// ---------------------------------------------------------------------------
// 分派
// ---------------------------------------------------------------------------

/**
 * 组装参与分派的项目：项目须在评审中、尚未开评；
 * 已锁定任务（以及范围外仍保留的未锁定任务）里的承办人计入该项目已有人数。
 */
export async function buildDispatchProjects(
  repos: RepositoryBundle,
  states: ReadonlyMap<string, ReviewItemState>,
  keptTasks: readonly ReviewAssignment[],
  projectIds: readonly string[],
  opts: { allowStarted: boolean },
): Promise<DispatchProject[]> {
  for (const projectId of projectIds) {
    const state = states.get(projectId);
    if (!state) throw new DomainError('VALIDATION_ERROR', `项目不在本次评审中：${projectId}`);
    if (state.started && !opts.allowStarted) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        `项目「${state.activity.title}」已开评，专家已确定，不能再分派`,
      );
    }
  }
  const [projectRows, memberRows] = await Promise.all([
    repos.projects.findProjectsByIds(projectIds),
    repos.projects.listProjectMemberIdsByProjectIds(projectIds),
  ]);
  const projectById = new Map(projectRows.map((p) => [p.id, p]));
  const membersByProject = new Map<string, Set<string>>();
  for (const row of memberRows) {
    let set = membersByProject.get(row.projectId);
    if (!set) {
      set = new Set<string>();
      membersByProject.set(row.projectId, set);
    }
    set.add(row.userId);
  }
  const result: DispatchProject[] = [];
  for (const projectId of projectIds) {
    const project = projectById.get(projectId);
    if (!project) throw new DomainError('NOT_FOUND', `项目不存在：${projectId}`);
    result.push({
      id: projectId,
      avoidance: project,
      memberIds: membersByProject.get(projectId) ?? new Set<string>(),
      lockedAssigneeIds: [
        ...new Set(
          keptTasks.filter((t) => t.projectIds.includes(projectId)).map((t) => t.assigneeId),
        ),
      ],
    });
  }
  return result;
}
