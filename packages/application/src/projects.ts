import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { VisibilityScope } from '../../domain/src/common/types.ts';
import {
  assertProjectSetExists,
  canViewSkeletonProject,
  sortActivitiesByStageAndOrder,
} from '../../domain/src/research/actions.ts';
import {
  matchesProgressFilter,
  projectProgressOf,
  projectRecordFromReviewItems,
  type ProjectProgress,
  type ProjectRecord,
  type StageReviewItemResult,
} from '../../domain/src/research/stages.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import {
  assertCanViewProject,
  itemStatusForRole,
  sanitizeExecutionForRole,
} from './review-shared.ts';
import { confirmedExecutionIds } from './review-confirmations.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';
import { assertLeaderNotProjectMember, can } from '../../domain/src/common/permissions.ts';
import { STAGES } from '../../domain/src/research/stages.ts';
import { joinNewProjectToTasks } from './task-progress.ts';
import { emitWorkflowFact } from './workflow-fact.ts';

export async function listProjects(
  ctx: UseCaseContext,
  input: { query: QueryInput<'listProjects'> },
) {
  const { repos, actor } = ctx;
  const q = input.query;
  const progressFilter = q.progress.toUpperCase();
  const keyword = q.keyword.toLowerCase();
  const industryCode = q.industryCode;
  const projectSetId = q.projectSetId || undefined;

  const [allRows, memberIds, expertIds, progressOf] = await Promise.all([
    repos.projects.listProjects({ projectSetId }),
    repos.projects.listMemberProjectIds(actor.id),
    repos.projects.listExpertAssignedProjectIds(actor.id),
    loadProjectProgress(repos),
  ]);
  const memberSet = new Set(memberIds);
  const expertSet = new Set(expertIds);

  const visible = allRows.filter((row) => {
    const ok = canViewSkeletonProject({
      project: row.project,
      userId: actor.id,
      userDeptCode: actor.deptCode,
      viewer: actor,
      isMember: memberSet.has(row.project.id),
      isAssignedExpert: expertSet.has(row.project.id),
    });
    if (!ok) return false;
    if (industryCode && row.project.industryCode !== industryCode) return false;
    if (progressFilter && !matchesProgressFilter(progressOf(row.project.id), progressFilter)) {
      return false;
    }
    if (
      keyword &&
      !row.project.name.toLowerCase().includes(keyword) &&
      !row.project.projectCode.toLowerCase().includes(keyword)
    ) {
      return false;
    }
    return true;
  });

  return visible.map((row) => ({
    ...row.project,
    ownerName: row.ownerName,
    projectSetName: row.projectSetName ?? null,
    progress: progressOf(row.project.id),
    activityCount: row.activityCount,
    passedCount: row.passedCount,
  }));
}

/** 一次读取推出项目环节、结局与推出依据所需的事实记录；列表、详情与语义视图共用。 */
export async function loadProjectRecords(
  repos: Pick<RepositoryContext, 'projects' | 'taskConclusions'>,
  projectIds?: string[],
): Promise<(projectId: string) => ProjectRecord> {
  const [results, terminated, initiations, initialTestConfirmed, delivered] = await Promise.all([
    repos.projects.listReviewItemResults(projectIds),
    repos.taskConclusions.listTerminatedProjectIds(projectIds),
    repos.taskConclusions.listProjectInitiationStates(projectIds),
    repos.taskConclusions.listInitialTestConfirmedProjectIds(projectIds),
    repos.taskConclusions.listDeliveredProjectIds(projectIds),
  ]);
  const terminatedIds = new Set(terminated);
  const initialTestIds = new Set(initialTestConfirmed);
  const deliveredIds = new Set(delivered);
  const initByProject = new Map(initiations.map((s) => [s.projectId, s]));
  const byProject = new Map<string, StageReviewItemResult[]>();
  for (const r of results) {
    const list = byProject.get(r.projectId) ?? [];
    list.push({ stageCode: r.stageCode, status: r.status, advisory: r.advisory });
    byProject.set(r.projectId, list);
  }
  return (projectId) => {
    const init = initByProject.get(projectId);
    return projectRecordFromReviewItems(byProject.get(projectId) ?? [], {
      researchTerminated: terminatedIds.has(projectId),
      initiation: init?.initiation ?? null,
      initiationTerminated: init?.initiationTerminated ?? false,
      initialTestConfirmed: initialTestIds.has(projectId),
      deliveryCompleted: deliveredIds.has(projectId),
    });
  };
}

/**
 * 项目的当前环节与结局由推出得到，不手工设置（DOC-02 §7.1）。
 * 返回按项目查进展的函数；一次读取，列表与详情共用。
 */
export async function loadProjectProgress(
  repos: Pick<RepositoryContext, 'projects' | 'taskConclusions'>,
  projectIds?: string[],
): Promise<(projectId: string) => ProjectProgress> {
  const recordOf = await loadProjectRecords(repos, projectIds);
  return (projectId) => projectProgressOf(recordOf(projectId));
}

export async function createProject(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createProject'> },
) {
  const { repos, actor } = ctx;
  const body = input.body;
  const projectCode = String(body.projectCode ?? '').trim();
  const name = String(body.name ?? '').trim();
  const deptCode = String(body.deptCode ?? '').trim();
  const industryCode = String(body.industryCode ?? '').trim();
  const ownerId = String(body.ownerId ?? actor.id).trim();
  const visibilityScope: VisibilityScope =
    body.visibilityScope === 'DEPT_ONLY' || body.visibilityScope === 'RESTRICTED'
      ? body.visibilityScope
      : 'PUBLIC_INTERNAL';
  const memberIds = Array.isArray(body.memberIds)
    ? body.memberIds.map((x: unknown) => String(x))
    : [];

  if (!projectCode || !name || !deptCode || !industryCode || !ownerId) {
    throw new DomainError('VALIDATION_ERROR', '项目编号、名称、部门、行业与负责人为必填项');
  }

  const dup = await repos.projects.findProjectByCode(projectCode);
  if (dup) {
    throw new DomainError('VALIDATION_ERROR', `项目编号「${projectCode}」已存在`);
  }

  const owner = await repos.users.findUserById(ownerId);
  if (!owner || owner.status !== 'ACTIVE') {
    throw new DomainError('VALIDATION_ERROR', '项目负责人不存在或已停用');
  }
  assertLeaderNotProjectMember(owner);
  if (memberIds.length > 0) {
    const memberUsers = await repos.users.findUsersByIds(memberIds);
    for (const u of memberUsers) assertLeaderNotProjectMember(u);
  }

  // 每个项目必属一个项目集（DOC-02 §7.2）
  const projectSetId = assertProjectSetExists(
    await repos.projectSets.findProjectSetById(String(body.projectSetId).trim()),
  ).id;

  const projectId = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    await tx.projects.createProject({
      id: projectId,
      projectCode,
      name,
      description: typeof body.description === 'string' ? body.description.trim() : null,
      deptCode,
      industryCode,
      ownerId,
      visibilityScope,
      memberIds,
      projectSetId,
    });
    // 新项目加入项目集里还没有完成的任务
    await joinNewProjectToTasks(tx, projectSetId, projectId, actor.id);
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'createProject',
      objectType: 'Project',
      objectId: projectId,
      action: 'PROJECT_CREATED',
      targetType: 'PROJECT',
      coordinates: { projectSetId, projectId },
      publicFact: {
        projectCode,
        name,
        deptCode,
        industryCode,
        visibilityScope,
        projectSetId,
      },
    });
  });

  const created = await repos.projects.findProjectById(projectId);
  return created!;
}

export async function getProject(ctx: UseCaseContext, input: { projectId: string }) {
  const { repos, actor } = ctx;
  const projectId = String(input.projectId);
  const project = await assertCanViewProject(repos, actor, projectId);

  const [members, stages, rawActivities] = await Promise.all([
    repos.projects.listProjectMembersWithUsers(projectId),
    Promise.resolve(STAGES),
    repos.activities.listActivitiesByProject(projectId),
  ]);

  const sortedActivities = sortActivitiesByStageAndOrder(rawActivities);
  const activityIds = sortedActivities.map((a) => a.id);
  const [specs, allExecs] = await Promise.all([
    repos.executions.listReviewSpecsByActivityIds(activityIds),
    repos.executions.listExecutionSummariesByActivityIds(activityIds),
  ]);
  const specByActivity = new Map(specs.map((s) => [s.activityId, s]));
  const confirmed = confirmedExecutionIds(allExecs);
  const execsByActivity = new Map<string, typeof allExecs>();
  for (const e of allExecs) {
    const list = execsByActivity.get(e.activityId);
    if (list) list.push(e);
    else execsByActivity.set(e.activityId, [e]);
  }
  const enrichedActivities = sortedActivities.map((act) => {
    const spec = specByActivity.get(act.id);
    const execs = execsByActivity.get(act.id) ?? [];
    const currentExec = act.currentExecutionId
      ? execs.find((e) => e.id === act.currentExecutionId)
      : execs.find(
          (e) =>
            !e.isRevoked && (e.lifecycleStatus === 'PREPARING' || e.lifecycleStatus === 'SCORING'),
        );

    const sanitizedCurrent = currentExec
      ? sanitizeExecutionForRole(currentExec, actor, { confirmed: confirmed.has(currentExec.id) })
      : null;
    return {
      ...act,
      status: itemStatusForRole(act.status, sanitizedCurrent?.awaitingConfirmation ?? false, actor),
      reviewSpec: spec ?? null,
      executionCount: execs.length,
      activeChainCount: execs.filter((e) => !e.isRevoked).length,
      currentExecutionSummary: sanitizedCurrent
        ? {
            id: sanitizedCurrent.id,
            depth: sanitizedCurrent.depth,
            sequenceNo: sanitizedCurrent.sequenceNo,
            lifecycleStatus: sanitizedCurrent.lifecycleStatus,
            outcome: sanitizedCurrent.outcome,
            isRevoked: sanitizedCurrent.isRevoked,
            scoreCap: sanitizedCurrent.scoreCap,
            finalScore: sanitizedCurrent.finalScore,
            submittedExpertCount: sanitizedCurrent.submittedExpertCount,
            awaitingConfirmation: sanitizedCurrent.awaitingConfirmation,
          }
        : null,
    };
  });

  const progress = (await loadProjectProgress(repos, [projectId]))(projectId);

  return {
    project,
    progress,
    stages,
    members,
    activities: enrichedActivities,
  };
}

export async function updateProject(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'updateProject'> },
) {
  const { repos, actor } = ctx;
  const projectId = String(input.projectId);
  const project = await repos.projects.findProjectById(projectId);
  if (!project) {
    throw new DomainError('NOT_FOUND', '项目不存在');
  }

  const memberRole = await repos.projects.getProjectMemberRole(projectId, actor.id);
  if (!can(actor, 'PROJECT_MANAGE') && project.ownerId !== actor.id && memberRole !== 'OWNER') {
    throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或项目负责人可更新项目信息');
  }

  const body = input.body;
  const nextVis =
    body.visibilityScope === 'PUBLIC_INTERNAL' ||
    body.visibilityScope === 'DEPT_ONLY' ||
    body.visibilityScope === 'RESTRICTED'
      ? body.visibilityScope
      : undefined;

  await repos.runInTx(async (tx) => {
    await tx.projects.updateProject(projectId, {
      name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined,
      description:
        body.description !== undefined
          ? body.description
            ? String(body.description).trim()
            : null
          : undefined,
      visibilityScope: nextVis,
    });
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'updateProject',
      objectType: 'Project',
      objectId: projectId,
      action: 'PROJECT_UPDATED',
      targetType: 'PROJECT',
      coordinates: { projectSetId: project.projectSetId, projectId },
      publicFact: nextVis !== undefined ? { visibilityScope: nextVis } : {},
    });
  });

  const updated = await repos.projects.findProjectById(projectId);
  return updated!;
}

export async function setProjectMembers(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'setProjectMembers'> },
) {
  const { repos, actor } = ctx;
  const projectId = String(input.projectId);
  const project = await repos.projects.findProjectById(projectId);
  if (!project) {
    throw new DomainError('NOT_FOUND', '项目不存在');
  }
  const memberRole = await repos.projects.getProjectMemberRole(projectId, actor.id);
  if (!can(actor, 'PROJECT_MANAGE') && project.ownerId !== actor.id && memberRole !== 'OWNER') {
    throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或项目负责人可维护项目成员');
  }

  const body = input.body;
  const rawMembers = Array.isArray(body.members) ? body.members : [];
  if (rawMembers.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '项目至少需要保留 1 位负责人');
  }

  const normalized: Array<{ userId: string; role: 'OWNER' | 'MEMBER' }> = [];
  const seen = new Set<string>();
  for (const m of rawMembers) {
    const uid = String(m.userId ?? '').trim();
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    const u = await repos.users.findUserById(uid);
    if (!u) {
      throw new DomainError('VALIDATION_ERROR', `成员 ${uid} 不存在`);
    }
    assertLeaderNotProjectMember(u);
    normalized.push({ userId: uid, role: m.role === 'OWNER' ? 'OWNER' : 'MEMBER' });
  }

  const primaryOwner = normalized.find((m) => m.role === 'OWNER');
  if (!primaryOwner) {
    throw new DomainError('VALIDATION_ERROR', '必须至少指定 1 位项目负责人 (OWNER)');
  }

  await repos.runInTx(async (tx) => {
    await tx.projects.replaceProjectMembers(projectId, normalized, primaryOwner.userId);
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'setProjectMembers',
      objectType: 'Project',
      objectId: projectId,
      action: 'PROJECT_MEMBERS_UPDATED',
      targetType: 'PROJECT',
      coordinates: { projectSetId: project.projectSetId, projectId },
      publicFact: { memberCount: normalized.length, primaryOwnerId: primaryOwner.userId },
    });
  });

  const updatedMembers = await repos.projects.listProjectMembersWithUsers(projectId);
  return updatedMembers;
}
