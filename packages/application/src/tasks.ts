import crypto from 'node:crypto';
import {
  excludeConflictingCandidates,
  type ExpertCandidateDTO,
} from '../../domain/src/activities/review/experts.ts';
import { assertReviewNotClosed } from '../../domain/src/activities/review/reviews.ts';
import type { Review } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import {
  assertTaskAdjustable,
  isTaskLocked,
  normalizeDispatchParams,
  planDispatch,
  projectTaskStatus,
  validateDispatchTasks,
  type DispatchProject,
} from '../../domain/src/tasks/dispatch.ts';
import type {
  DispatchParams,
  DispatchPlan,
  Task,
  TaskStatus,
} from '../../domain/src/tasks/types.ts';
import type { QueryInput, ReqBody, UseCaseContext } from './context.ts';
import {
  listActiveReviewTasks,
  loadReviewItemStates,
  refreshReviewTaskStatuses,
  reviewTaskTitle,
  startedProjectIds,
  type ReviewItemState,
} from './review-tasks.ts';
import { can } from '../../domain/src/common/permissions.ts';

/**
 * v6 第 4 步：通用任务与分派（DOC-00 §2.8、§2.10）。
 *
 * 分派按任务类型进行；目前只有评审任务：来源是一次评审，项目是评审里的项目，
 * 锁定与完成由评审项是否开评、是否进入终态决定（见 review-tasks.ts）。
 */

const TASK_STATUSES: ReadonlySet<string> = new Set(['OPEN', 'DONE', 'CANCELLED']);

function isBizAdmin(actor: UserRecord): boolean {
  return can(actor, 'TASK_MANAGE');
}

function uniqueIds(ids: ReadonlyArray<string | number> | undefined): string[] {
  return [...new Set((ids ?? []).map((x) => String(x).trim()))].filter(Boolean);
}

async function loadReview(repos: RepositoryBundle, reviewId: string): Promise<Review> {
  const review = await repos.reviews.findReviewById(reviewId);
  if (!review) throw new DomainError('NOT_FOUND', '评审不存在');
  return review;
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
  task: Task;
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
async function buildTaskViews(repos: RepositoryBundle, tasks: Task[]): Promise<TaskView[]> {
  if (tasks.length === 0) return [];
  const reviewIds = [...new Set(tasks.map((t) => t.sourceId))];
  const allProjectIds = [...new Set(tasks.flatMap((t) => t.projectIds))];

  const [reviewList, stateList, userList, projectList] = await Promise.all([
    Promise.all(reviewIds.map((id) => repos.reviews.findReviewById(id))),
    Promise.all(reviewIds.map((id) => loadReviewItemStates(repos, id))),
    repos.users.findUsersByIds([...new Set(tasks.map((t) => t.assigneeId))]),
    repos.projects.findProjectsByIds(allProjectIds),
  ]);
  const reviews = new Map(reviewIds.map((id, i) => [id, reviewList[i]]));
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

async function loadVisibleTask(ctx: UseCaseContext, taskId: string): Promise<Task> {
  const task = await ctx.repos.tasks.findTaskById(taskId);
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
  const tasks = await repos.tasks.listTasks({
    taskType: q.taskType ? 'REVIEW' : undefined,
    sourceType: q.sourceType || q.sourceId ? 'REVIEW' : undefined,
    sourceId: q.sourceId || undefined,
    assigneeId: onlyMine ? actor.id : q.assigneeId || undefined,
    statuses: statuses.length ? (statuses as TaskStatus[]) : undefined,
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
    const task = await tx.tasks.findTaskById(taskId);
    if (!task) throw new DomainError('NOT_FOUND', '任务不存在');
    if (body.status === 'CANCELLED') {
      const states = await loadReviewItemStates(tx, task.sourceId);
      assertTaskAdjustable(task, isTaskLocked(task, startedProjectIds(states)));
    } else if (task.status === 'CANCELLED') {
      throw new DomainError('INVALID_STATE_TRANSITION', '任务已取消，不能再修改');
    }
    await tx.tasks.updateTask(taskId, { title, status: body.status });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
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
    const task = await tx.tasks.findTaskById(taskId);
    if (!task) throw new DomainError('NOT_FOUND', '任务不存在');
    const review = (await tx.reviews.findReviewByIdForUpdate(task.sourceId))!;
    assertReviewNotClosed(review);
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
      limits,
    });

    await tx.tasks.setTaskProjects(taskId, projectIds);
    const next = projectTaskStatus(
      task.status,
      projectIds.map((id) => states.get(id)?.finished ?? false),
    );
    if (next !== task.status) await tx.tasks.updateTask(taskId, { status: next });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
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
async function buildDispatchProjects(
  repos: RepositoryBundle,
  states: ReadonlyMap<string, ReviewItemState>,
  keptTasks: readonly Task[],
  projectIds: readonly string[],
  opts: { allowStarted: boolean },
): Promise<DispatchProject[]> {
  const result: DispatchProject[] = [];
  for (const projectId of projectIds) {
    const state = states.get(projectId);
    if (!state) throw new DomainError('VALIDATION_ERROR', `项目不在本次评审中：${projectId}`);
    if (state.started && !opts.allowStarted) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        `项目「${state.activity.title}」已开评，专家已确定，不能再分派`,
      );
    }
    const project = await repos.projects.findProjectById(projectId);
    if (!project) throw new DomainError('NOT_FOUND', `项目不存在：${projectId}`);
    result.push({
      id: projectId,
      avoidance: project,
      memberIds: new Set(await repos.projects.getProjectMemberIds(projectId)),
      lockedAssigneeIds: [
        ...new Set(
          keptTasks.filter((t) => t.projectIds.includes(projectId)).map((t) => t.assigneeId),
        ),
      ],
    });
  }
  return result;
}

/**
 * 分派的出发点：评审下未取消的任务分成两类——
 * 保留不动的（已锁定，或不涉及本次范围内项目的未锁定任务）计入人数与负荷；
 * 其余未锁定任务在确认时拿掉范围内的项目（空了就取消），由新预案重新安排。
 */
async function loadDispatchBaseline(
  repos: RepositoryBundle,
  review: Review,
  scope: readonly string[] | undefined,
) {
  const states = await loadReviewItemStates(repos, review.id);
  const started = startedProjectIds(states);
  const scopeIds = scope
    ? uniqueIds(scope)
    : [...states.values()].filter((s) => !s.started).map((s) => s.projectId);
  const scopeSet = new Set(scopeIds);
  const active = await listActiveReviewTasks(repos, review.id);
  const lockedTasks = active.filter((t) => isTaskLocked(t, started));
  const unlockedTasks = active.filter((t) => !isTaskLocked(t, started));

  // 每位承办人已占用的项目数：锁定任务的全部项目 + 未锁定任务中范围外的项目。
  const keptLoads = new Map<string, number>();
  const bump = (userId: string, n: number) =>
    n > 0 && keptLoads.set(userId, (keptLoads.get(userId) ?? 0) + n);
  for (const t of lockedTasks) bump(t.assigneeId, t.projectIds.length);
  for (const t of unlockedTasks) {
    bump(t.assigneeId, t.projectIds.filter((id) => !scopeSet.has(id)).length);
  }
  const affectedTasks = unlockedTasks.filter((t) => t.projectIds.some((id) => scopeSet.has(id)));
  return { states, scopeIds, lockedTasks, unlockedTasks, affectedTasks, keptLoads };
}

async function loadCandidates(
  repos: RepositoryBundle,
  candidateUserIds: ReadonlyArray<string | number> | undefined,
): Promise<UserRecord[]> {
  if (candidateUserIds && candidateUserIds.length > 0) {
    const users: UserRecord[] = [];
    for (const id of uniqueIds(candidateUserIds)) {
      const u = await repos.users.findUserById(id);
      if (!u) throw new DomainError('VALIDATION_ERROR', `候选专家不存在：${id}`);
      assertDispatchableExpert(u);
      users.push(u);
    }
    return users;
  }
  const { items } = await repos.users.listUsers({
    isExpert: true,
    status: 'ACTIVE',
    page: 1,
    pageSize: 10_000,
  });
  return items
    .filter((u) => u.isExpert && u.status === 'ACTIVE')
    .sort(
      (a, b) =>
        a.displayName.localeCompare(b.displayName, 'zh-Hans-CN') || a.id.localeCompare(b.id),
    );
}

function assertDispatchableExpert(u: UserRecord): void {
  if (u.status !== 'ACTIVE') {
    throw new DomainError('VALIDATION_ERROR', `人员「${u.displayName}」账号已禁用，不能承办任务`);
  }
  if (!u.isExpert) {
    throw new DomainError('VALIDATION_ERROR', `人员「${u.displayName}」不在专家库中`);
  }
}

function assertReviewSource(sourceRef: { type: string; id: string }, taskType?: string): string {
  if ((taskType ?? 'REVIEW') !== 'REVIEW' || sourceRef.type !== 'REVIEW') {
    throw new DomainError('VALIDATION_ERROR', '目前只支持评审任务的分派');
  }
  return String(sourceRef.id).trim();
}

/** 分派预案：只计算，不写库。 */
export async function previewDispatch(
  ctx: UseCaseContext,
  input: { body: ReqBody<'dispatchPreview'> },
) {
  const { repos } = ctx;
  const body = input.body;
  const reviewId = assertReviewSource(body.sourceRef, body.taskType);
  const review = await loadReview(repos, reviewId);
  assertReviewNotClosed(review);
  const params = normalizeDispatchParams(body.params);

  const base = await loadDispatchBaseline(repos, review, body.projectIds?.map(String));
  const keptTasks = [
    ...base.lockedTasks,
    // 范围外的项目留在原任务里，不受这次分派影响。
  ];
  const projects = await buildDispatchProjects(repos, base.states, keptTasks, base.scopeIds, {
    allowStarted: false,
  });
  const candidates = await loadCandidates(repos, body.candidateUserIds);
  const draft = planDispatch({
    projects,
    candidates,
    params,
    lockedLoads: base.keptLoads,
  });
  const title = reviewTaskTitle(review);

  const plan: DispatchPlan = {
    taskType: 'REVIEW',
    sourceRef: { type: 'REVIEW', id: review.id },
    params,
    projectIds: base.scopeIds,
    tasks: draft.tasks.map((t) => ({ title, ...t })),
    conflicts: draft.conflicts,
    unfilledProjectIds: draft.unfilledProjectIds,
  };

  return {
    ...plan,
    /** 预览用的名册：候选人、范围内项目与已锁定任务，前端据此展示与调整预案。 */
    candidates: candidates.map((u) => ({
      userId: u.id,
      displayName: u.displayName,
      deptCode: u.deptCode,
      industryCode: u.industryCode,
      lockedProjectCount: base.keptLoads.get(u.id) ?? 0,
    })),
    projects: await (async () => {
      const byId = new Map(
        (await repos.projects.findProjectsByIds(projects.map((p) => p.id))).map((x) => [x.id, x]),
      );
      return projects.map((p) => ({
        projectId: p.id,
        projectCode: byId.get(p.id)?.projectCode ?? null,
        name: byId.get(p.id)?.name ?? null,
        lockedAssigneeIds: p.lockedAssigneeIds,
      }));
    })(),
    lockedTaskIds: base.lockedTasks.map((t) => t.id),
    /** 确认后会被调整的未锁定任务（拿掉范围内项目，空了就取消）。 */
    replacedTaskIds: base.affectedTasks.map((t) => t.id),
  };
}

/** 确认预案：单事务内锁住评审、重新校验回避，再调整未锁定任务、生成新任务、通知承办人。 */
export async function confirmDispatch(
  ctx: UseCaseContext,
  input: { body: ReqBody<'dispatchConfirm'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const plan = input.body.plan;
  const reviewId = assertReviewSource(plan.sourceRef, plan.taskType);
  await loadReview(repos, reviewId);
  const params: DispatchParams = normalizeDispatchParams(plan.params);
  const scope = uniqueIds(plan.projectIds);
  if (scope.length === 0) throw new DomainError('VALIDATION_ERROR', '分派范围至少包含一个项目');

  const result = await repos.runInTx(async (tx) => {
    const review = (await tx.reviews.findReviewByIdForUpdate(reviewId))!;
    assertReviewNotClosed(review);
    const base = await loadDispatchBaseline(tx, review, scope);
    const projects = await buildDispatchProjects(tx, base.states, base.lockedTasks, scope, {
      allowStarted: false,
    });

    const people = new Map<string, UserRecord>();
    for (const t of plan.tasks) {
      const id = String(t.assigneeUserId).trim();
      if (people.has(id)) continue;
      const u = await tx.users.findUserById(id);
      if (!u) throw new DomainError('VALIDATION_ERROR', `承办人不存在：${id}`);
      assertDispatchableExpert(u);
      people.set(id, u);
    }
    const tasks = validateDispatchTasks({
      tasks: plan.tasks.map((t) => ({
        title: t.title,
        assigneeUserId: t.assigneeUserId,
        projectIds: uniqueIds(t.projectIds),
      })),
      projects: new Map(projects.map((p) => [p.id, p])),
      people,
      // 人工调整也不能突破人数与上限：锁定任务与范围外项目的占用计入每人上限。
      limits: { params, keptLoads: base.keptLoads },
    });

    // 未锁定任务：拿掉范围内的项目，空了就取消；同一承办人的新项目并回他保留的任务。
    const scopeSet = new Set(scope);
    const kept = new Map<string, Task>();
    let cancelled = 0;
    for (const t of base.affectedTasks) {
      const remaining = t.projectIds.filter((id) => !scopeSet.has(id));
      await tx.tasks.setTaskProjects(t.id, remaining);
      if (remaining.length === 0) {
        await tx.tasks.updateTask(t.id, { status: 'CANCELLED' });
        cancelled += 1;
      } else {
        kept.set(t.assigneeId, { ...t, projectIds: remaining });
      }
    }
    for (const t of base.unlockedTasks) {
      if (!base.affectedTasks.includes(t) && !kept.has(t.assigneeId)) kept.set(t.assigneeId, t);
    }

    const defaultTitle = reviewTaskTitle(review);
    const touchedTaskIds: string[] = [];
    for (const t of tasks) {
      const existing = kept.get(t.assigneeUserId);
      let taskId: string;
      if (existing) {
        taskId = existing.id;
        await tx.tasks.setTaskProjects(taskId, [...existing.projectIds, ...t.projectIds]);
      } else {
        taskId = crypto.randomUUID();
        const title = (t.title ?? '').trim().slice(0, 128) || defaultTitle;
        await tx.tasks.createTask({
          id: taskId,
          taskType: 'REVIEW',
          title,
          assigneeId: t.assigneeUserId,
          assigneeRole: 'EXPERT',
          sourceType: 'REVIEW',
          sourceId: review.id,
          projectIds: t.projectIds,
          createdBy: actor.id,
        });
      }
      touchedTaskIds.push(taskId);
      await tx.notifications.insertNotification({
        id: crypto.randomUUID(),
        recipientId: t.assigneeUserId,
        category: 'SYSTEM',
        title: `新的评审任务：${review.title}（${t.projectIds.length} 个项目）`,
        content: '您被分派参与本次评审，开评后请在待办中完成任务内各项目的打分。',
        targetUrl: '/',
        refEntityId: taskId,
      });
    }

    await tx.reviews.updateReview(review.id, { dispatchParams: params });
    await refreshReviewTaskStatuses(tx, review.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'TASK_DISPATCHED',
      targetType: 'REVIEW',
      targetId: review.id,
      diffSnapshot: {
        params,
        projectIds: scope,
        tasks: tasks.map((t) => ({ assigneeUserId: t.assigneeUserId, projectIds: t.projectIds })),
        cancelledTaskCount: cancelled,
      },
      clientIp,
    });
    return { touchedTaskIds, cancelled };
  });

  const active = await listActiveReviewTasks(repos, reviewId);
  return {
    reviewId,
    taskIds: result.touchedTaskIds,
    cancelledTaskCount: result.cancelled,
    tasks: await buildTaskViews(repos, active),
  };
}

/**
 * 执行中更换专家的候选人：在库的活跃专家，按三条回避规则过滤，
 * pendingCount 为其进行中任务里尚未结束的项目数，供管理员挑负荷低的人。
 * （首次分派走 /tasks/dispatch/preview，这里只服务更换专家。）
 */
export async function listReplacementCandidates(
  ctx: UseCaseContext,
  input: { activityId: string },
): Promise<ExpertCandidateDTO[]> {
  const { repos } = ctx;
  const activity = await repos.activities.findActivityById(String(input.activityId));
  if (!activity) throw new DomainError('NOT_FOUND', '评审项不存在');
  const project = await repos.projects.findProjectById(activity.projectId);
  if (!project) throw new DomainError('NOT_FOUND', '项目不存在');
  const [experts, openTasks, memberIds] = await Promise.all([
    loadCandidates(repos, undefined),
    repos.tasks.listTasks({ statuses: ['OPEN'] }),
    repos.projects.getProjectMemberIds(project.id),
  ]);
  // 负荷只算进行中任务里尚未结束的项目（同一评审的结束情况只读一次）。
  const statesByReview = new Map<string, Map<string, ReviewItemState>>();
  const load = new Map<string, number>();
  for (const t of openTasks) {
    if (!statesByReview.has(t.sourceId)) {
      statesByReview.set(t.sourceId, await loadReviewItemStates(repos, t.sourceId));
    }
    const states = statesByReview.get(t.sourceId)!;
    const pending = t.projectIds.filter((id) => !(states.get(id)?.finished ?? false)).length;
    load.set(t.assigneeId, (load.get(t.assigneeId) ?? 0) + pending);
  }
  const pool: ExpertCandidateDTO[] = experts.map((u) => ({
    userId: u.id,
    displayName: u.displayName,
    deptCode: u.deptCode,
    industryCode: u.industryCode,
    pendingCount: load.get(u.id) ?? 0,
  }));
  return excludeConflictingCandidates(pool, project, {
    projectMemberIds: new Set(memberIds),
  }).sort(
    (a, b) =>
      a.pendingCount - b.pendingCount ||
      a.displayName.localeCompare(b.displayName, 'zh-Hans-CN') ||
      a.userId.localeCompare(b.userId),
  );
}
