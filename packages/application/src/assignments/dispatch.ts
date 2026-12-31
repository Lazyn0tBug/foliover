/**
 * 任务分派：按评审项与专家生成分派预案（只计算不写库）、确认分派写入任务，以及更换专家时的候选人。
 * 专家须为启用的专家账号，并经过回避规则筛选。
 */
import crypto from 'node:crypto';
import {
  excludeConflictingCandidates,
  type ExpertCandidateDTO,
} from '../../../domain/src/review/experts.ts';
import { assertReviewNotClosed } from '../../../domain/src/review/reviews.ts';
import type { Review } from '../../../domain/src/review/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { actorRoleOf, isScoreBlind } from '../../../domain/src/common/permissions.ts';
import type { UserRecord } from '../../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import {
  isTaskLocked,
  normalizeDispatchParams,
  planDispatch,
  validateDispatchTasks,
} from '../../../domain/src/review/assignments/dispatch.ts';
import { reasonsForReviewMode } from '../../../domain/src/review/assignments/avoidance.ts';
import type {
  DispatchParams,
  DispatchPlan,
  ReviewAssignment,
} from '../../../domain/src/review/assignments/types.ts';
import type { ReqBody, UseCaseContext } from '../context.ts';
import { publishDomainEvent } from '../domain-events.ts';
import { loadItemRule } from '../review-rule.ts';
import { assertReviewBizAdminNoConflict } from '../role-conflicts.ts';
import {
  listActiveReviewTasks,
  loadReviewItemStates,
  refreshReviewTaskStatuses,
  reviewTaskTitle,
  startedProjectIds,
  type ReviewItemState,
} from './review-tasks.ts';
import { buildDispatchProjects, buildTaskViews } from './tasks.ts';
import { loadReview, uniqueIds } from '../review-shared.ts';

/**
 * 分派的出发点：评审下未取消的任务分成两类——
 * 保留不动的（已锁定，或不涉及本次范围内项目的未锁定任务）计入人数与负荷；
 * 其余未锁定任务在确认时拿掉范围内的项目（空了就取消），由新预案重新安排。
 */
export async function loadDispatchBaseline(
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
  expertGroupMemberIds?: ReadonlySet<string> | null,
): Promise<UserRecord[]> {
  if (candidateUserIds && candidateUserIds.length > 0) {
    const users: UserRecord[] = [];
    for (const id of uniqueIds(candidateUserIds)) {
      if (expertGroupMemberIds && !expertGroupMemberIds.has(id)) {
        throw new DomainError('VALIDATION_ERROR', `候选专家不在所选专家组中：${id}`);
      }
      const u = await repos.users.findUserById(id);
      if (!u) throw new DomainError('VALIDATION_ERROR', `候选专家不存在：${id}`);
      assertDispatchableExpert(u);
      users.push(u);
    }
    return users;
  }
  if (expertGroupMemberIds) {
    const users = await repos.users.findUsersByIds([...expertGroupMemberIds]);
    return users
      .filter((u) => u.isExpert && u.status === 'ACTIVE' && !isScoreBlind(u))
      .sort(
        (a, b) =>
          a.displayName.localeCompare(b.displayName, 'zh-Hans-CN') || a.id.localeCompare(b.id),
      );
  }
  // 分派预案只取在职专家，通常不超过几百人；500 足够覆盖大多数组织，1 万是过度防御
  const { items } = await repos.users.listUsers({
    isExpert: true,
    status: 'ACTIVE',
    page: 1,
    pageSize: 500,
  });
  return items
    .filter((u) => u.isExpert && u.status === 'ACTIVE' && !isScoreBlind(u))
    .sort(
      (a, b) =>
        a.displayName.localeCompare(b.displayName, 'zh-Hans-CN') || a.id.localeCompare(b.id),
    );
}

function assertDispatchableExpert(u: UserRecord): void {
  if (u.status !== 'ACTIVE') {
    throw new DomainError('VALIDATION_ERROR', `人员「${u.displayName}」账号已禁用，不能承办任务`);
  }
  if (isScoreBlind(u)) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `人员「${u.displayName}」为系统管理员，实行分数盲视隔离，不能承办评审任务`,
    );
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
  const { repos, actor } = ctx;
  const body = input.body;
  const reviewId = assertReviewSource(body.sourceRef, body.taskType);
  const review = await loadReview(repos, reviewId);
  assertReviewNotClosed(review);
  await assertReviewBizAdminNoConflict(repos, actor, review);

  const rule = await loadItemRule(repos, review);
  const reasons = reasonsForReviewMode(rule.reviewMode);
  const effectiveGroupId =
    body.expertGroupId !== undefined ? body.expertGroupId || null : review.expertGroupId;
  let groupMemberIds: ReadonlySet<string> | null = null;
  if (rule.reviewMode === 'EXPERT_GROUP') {
    if (!effectiveGroupId) {
      throw new DomainError('VALIDATION_ERROR', '专家组评审须先选定一个专家组');
    }
    const group = await repos.expertGroups.findExpertGroupById(effectiveGroupId);
    if (!group) throw new DomainError('NOT_FOUND', '指定的专家组不存在');
    if (body.expertGroupId && !group.isActive) {
      throw new DomainError('VALIDATION_ERROR', `专家组「${group.name}」已停用`);
    }
    groupMemberIds = new Set(group.memberIds);
  }

  const base = await loadDispatchBaseline(repos, review, body.projectIds?.map(String));
  const keptTasks = [
    ...base.lockedTasks,
    // 范围外的项目留在原任务里，不受这次分派影响。
  ];
  const projects = await buildDispatchProjects(repos, base.states, keptTasks, base.scopeIds, {
    allowStarted: false,
  });
  const candidates = await loadCandidates(repos, body.candidateUserIds, groupMemberIds);
  const params = body.allExpertsAllProjects
    ? { expertsPerProject: Math.max(1, candidates.length), maxProjectsPerExpert: null }
    : normalizeDispatchParams(body.params);
  const draft = planDispatch({
    projects,
    candidates,
    params,
    lockedLoads: base.keptLoads,
    reasons,
    organizerId: review.createdBy,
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
    reviewMode: rule.reviewMode,
    expertGroupId: effectiveGroupId,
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
    await assertReviewBizAdminNoConflict(tx, actor, review);

    const rule = await loadItemRule(tx, review);
    const reasons = reasonsForReviewMode(rule.reviewMode);
    const effectiveGroupId =
      plan.expertGroupId !== undefined ? plan.expertGroupId || null : review.expertGroupId;
    let groupName: string | null = null;
    let groupMemberIds: ReadonlySet<string> | null = null;
    if (rule.reviewMode === 'EXPERT_GROUP') {
      if (!effectiveGroupId) {
        throw new DomainError('VALIDATION_ERROR', '专家组评审须先选定一个专家组');
      }
      const group = await tx.expertGroups.findExpertGroupById(effectiveGroupId);
      if (!group) throw new DomainError('NOT_FOUND', '指定的专家组不存在');
      if (plan.expertGroupId && !group.isActive) {
        throw new DomainError('VALIDATION_ERROR', `专家组「${group.name}」已停用`);
      }
      groupName = group.name;
      groupMemberIds = new Set(group.memberIds);
    }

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
      if (groupMemberIds && !groupMemberIds.has(id)) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `人员「${u.displayName}」不在专家组「${groupName}」中`,
        );
      }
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
      reasons,
      organizerId: review.createdBy,
      // 人工调整也不能突破人数与上限：锁定任务与范围外项目的占用计入每人上限。
      limits: { params, keptLoads: base.keptLoads },
    });

    // 未锁定任务：拿掉范围内的项目，空了就取消；同一承办人的新项目并回他保留的任务。
    const scopeSet = new Set(scope);
    const kept = new Map<string, ReviewAssignment>();
    let cancelled = 0;
    for (const t of base.affectedTasks) {
      const remaining = t.projectIds.filter((id) => !scopeSet.has(id));
      await tx.reviewAssignments.setTaskProjects(t.id, remaining);
      if (remaining.length === 0) {
        await tx.reviewAssignments.updateTask(t.id, { status: 'CANCELLED' });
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
        await tx.reviewAssignments.setTaskProjects(taskId, [
          ...existing.projectIds,
          ...t.projectIds,
        ]);
      } else {
        taskId = crypto.randomUUID();
        const title = (t.title ?? '').trim().slice(0, 128) || defaultTitle;
        await tx.reviewAssignments.createTask({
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
      await publishDomainEvent(tx, {
        type: 'EXPERT_DISPATCHED',
        notification: {
          recipientIds: [t.assigneeUserId],
          category: 'SYSTEM',
          title: `新的评审任务：${review.title}（${t.projectIds.length} 个项目）`,
          content: '您被分派参与本次评审，开评后请在待办中完成任务内各项目的打分。',
          targetUrl: '/',
          refEntityId: taskId,
        },
      });
    }

    await tx.reviews.updateReview(review.id, {
      dispatchParams: params,
      ...(plan.expertGroupId !== undefined ? { expertGroupId: effectiveGroupId } : {}),
    });
    await refreshReviewTaskStatuses(tx, review.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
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
  const review = activity.reviewId
    ? await repos.reviews.findReviewById(activity.reviewId)
    : undefined;
  const rule = await loadItemRule(repos, review);
  const reasons = reasonsForReviewMode(rule.reviewMode);
  let groupMemberIds: ReadonlySet<string> | null = null;
  if (rule.reviewMode === 'EXPERT_GROUP' && review?.expertGroupId) {
    const group = await repos.expertGroups.findExpertGroupById(review.expertGroupId);
    if (group) groupMemberIds = new Set(group.memberIds);
  }
  const [experts, openTasks, memberIds] = await Promise.all([
    loadCandidates(repos, undefined, groupMemberIds),
    repos.reviewAssignments.listTasks({ statuses: ['OPEN'] }),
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
  return excludeConflictingCandidates(
    pool,
    project,
    {
      projectMemberIds: new Set(memberIds),
      organizerId: review?.createdBy ?? null,
    },
    reasons,
  ).sort(
    (a, b) =>
      a.pendingCount - b.pendingCount ||
      a.displayName.localeCompare(b.displayName, 'zh-Hans-CN') ||
      a.userId.localeCompare(b.userId),
  );
}
