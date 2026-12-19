import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { VisibilityScope } from '../../domain/src/common/types.ts';
import {
  assertBatchExists,
  canViewSkeletonProject,
  deriveProjectProgress,
  sortActivitiesByStageAndOrder,
} from '../../domain/src/skeleton/actions.ts';
import type { ProjectProgress } from '../../domain/src/skeleton/types.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import { assertCanViewProject, sanitizeExecutionForRole } from './review-shared.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';
import { can } from '../../domain/src/common/permissions.ts';

export async function listProjects(
  ctx: UseCaseContext,
  input: { query: QueryInput<'listProjects'> },
) {
  const { repos, actor } = ctx;
  const q = input.query;
  const progressFilter = q.progress.toUpperCase();
  const keyword = q.keyword.toLowerCase();
  const industryCode = q.industryCode;
  const batchId = q.batchId || undefined;

  const [allRows, memberIds, expertIds, progressOf] = await Promise.all([
    repos.projects.listProjects({ batchId }),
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
      platformRole: actor.platformRole,
      isMember: memberSet.has(row.project.id),
      isAssignedExpert: expertSet.has(row.project.id),
    });
    if (!ok) return false;
    if (industryCode && row.project.industryCode !== industryCode) return false;
    if (progressFilter) {
      const code = progressOf(row.project.id).stageCode ?? 'NONE';
      if (code !== progressFilter) return false;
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
    currentStageName: row.currentStageName,
    batchName: row.batchName ?? null,
    progress: progressOf(row.project.id),
    activityCount: row.activityCount,
    passedCount: row.passedCount,
  }));
}

/**
 * 项目状态由研发阶段评审通过推出（含已停用的阶段，避免历史结果丢失）。
 * 返回按项目查状态的函数；一次读取，列表与详情共用。
 */
export async function loadProjectProgress(
  repos: RepositoryContext,
  projectIds?: string[],
): Promise<(projectId: string) => ProjectProgress> {
  const [stages, passed] = await Promise.all([
    repos.stages.listStageDefinitions(true),
    repos.projects.listPassedReviewStages(projectIds),
  ]);
  const byProject = new Map<string, Set<string>>();
  for (const p of passed) {
    const set = byProject.get(p.projectId) ?? new Set<string>();
    set.add(p.stageCode);
    byProject.set(p.projectId, set);
  }
  return (projectId) => deriveProjectProgress(stages, byProject.get(projectId) ?? new Set());
}

export async function createProject(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createProject'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const body = input.body;
  const projectCode = String(body.projectCode ?? '').trim();
  const name = String(body.name ?? '').trim();
  const deptCode = String(body.deptCode ?? '').trim();
  const industryCode = String(body.industryCode ?? '').trim();
  const ownerId = String(body.ownerId ?? actor.id).trim();
  const requestedStageCode = body.currentStageCode
    ? String(body.currentStageCode).trim().toUpperCase()
    : null;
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

  const stages = await repos.stages.listStageDefinitions(false);
  let currentStageCode = requestedStageCode;
  if (currentStageCode) {
    if (!stages.some((s) => s.stageCode === currentStageCode)) {
      throw new DomainError('VALIDATION_ERROR', `阶段编码 ${currentStageCode} 不存在或已停用`);
    }
  } else {
    currentStageCode = stages[0]?.stageCode ?? null;
  }

  const requestedBatchId = body.batchId ? String(body.batchId).trim() : '';
  const batchId = requestedBatchId
    ? assertBatchExists(await repos.batches.findBatchById(requestedBatchId)).id
    : null;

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
      currentStageCode,
      visibilityScope,
      memberIds,
      batchId,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'PROJECT_CREATED',
      targetType: 'PROJECT',
      targetId: projectId,
      diffSnapshot: {
        projectCode,
        name,
        deptCode,
        industryCode,
        currentStageCode,
        visibilityScope,
        batchId,
      },
      clientIp: clientIp,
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
    repos.stages.listStageDefinitions(true),
    repos.activities.listActivitiesByProject(projectId),
  ]);

  const sortedActivities = sortActivitiesByStageAndOrder(rawActivities);
  const activityIds = sortedActivities.map((a) => a.id);
  const [specs, allExecs] = await Promise.all([
    repos.executions.listReviewSpecsByActivityIds(activityIds),
    repos.executions.listExecutionSummariesByActivityIds(activityIds),
  ]);
  const specByActivity = new Map(specs.map((s) => [s.activityId, s]));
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

    const sanitizedCurrent = currentExec ? sanitizeExecutionForRole(currentExec, actor) : null;
    return {
      ...act,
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
          }
        : null,
    };
  });

  const currentStage = stages.find((s) => s.stageCode === project.currentStageCode) ?? null;
  const progress = (await loadProjectProgress(repos, [projectId]))(projectId);

  return {
    project,
    progress,
    currentStage,
    stages,
    members,
    activities: enrichedActivities,
  };
}

export async function updateProject(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'updateProject'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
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
  let nextStageCode = body.currentStageCode;
  if (nextStageCode !== undefined && nextStageCode !== null) {
    nextStageCode = String(nextStageCode).trim().toUpperCase();
    const stages = await repos.stages.listStageDefinitions(true);
    if (!stages.some((s) => s.stageCode === nextStageCode)) {
      throw new DomainError('VALIDATION_ERROR', `阶段编码 ${nextStageCode} 不存在`);
    }
  }

  // 批次归属：仅业务管理员可调整；null / 空串表示移出批次；不传表示不变。
  let nextBatchId: string | null | undefined;
  if (body.batchId !== undefined) {
    const requested = body.batchId ? String(body.batchId).trim() : '';
    if ((requested || null) !== (project.batchId ?? null)) {
      if (!can(actor, 'PROJECT_MANAGE')) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员可调整项目所属批次');
      }
      nextBatchId = requested
        ? assertBatchExists(await repos.batches.findBatchById(requested)).id
        : null;
    }
  }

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
      currentStageCode: nextStageCode,
      visibilityScope: nextVis,
      batchId: nextBatchId,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'PROJECT_UPDATED',
      targetType: 'PROJECT',
      targetId: projectId,
      diffSnapshot: {
        currentStageCode: nextStageCode ?? project.currentStageCode,
        ...(nextBatchId !== undefined ? { batchId: nextBatchId } : {}),
      },
      clientIp: clientIp,
    });
  });

  const updated = await repos.projects.findProjectById(projectId);
  return updated!;
}

export async function setProjectMembers(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'setProjectMembers'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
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
    normalized.push({ userId: uid, role: m.role === 'OWNER' ? 'OWNER' : 'MEMBER' });
  }

  const primaryOwner = normalized.find((m) => m.role === 'OWNER');
  if (!primaryOwner) {
    throw new DomainError('VALIDATION_ERROR', '必须至少指定 1 位项目负责人 (OWNER)');
  }

  await repos.runInTx(async (tx) => {
    await tx.projects.replaceProjectMembers(projectId, normalized, primaryOwner.userId);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'PROJECT_MEMBERS_UPDATED',
      targetType: 'PROJECT',
      targetId: projectId,
      diffSnapshot: { memberCount: normalized.length, primaryOwnerId: primaryOwner.userId },
      clientIp: clientIp,
    });
  });

  const updatedMembers = await repos.projects.listProjectMembersWithUsers(projectId);
  return updatedMembers;
}
