import crypto from 'node:crypto';
import type { Hono } from 'hono';
import {
  assertCanReplaceExecutionExpert,
  assertCanReturnExecutionSubmission,
  assertCanStartExecution,
  assertCanViewExecutionScores,
  completeReviewExecution,
  planRevokeOrAbortExecution,
  prepareNewExecution,
  projectReviewActivityState,
  validateAndScoreHybridSubmission,
  validateHybridDraftSubmission,
} from '../../../packages/domain/src/activities/review/actions.ts';
import type { ReviewExecution } from '../../../packages/domain/src/activities/review/types.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { UserRecord, VisibilityScope } from '../../../packages/domain/src/common/types.ts';
import type {
  AdminExecutionTodo,
  V5RepositoryBundle,
  V5RepositoryContext,
} from '../../../packages/domain/src/ports/v5-repositories.ts';
import { assertExpertsSatisfyAvoidance } from '../../../packages/domain/src/review/actions.ts';
import {
  canViewSkeletonProject,
  sortActivitiesByStageAndOrder,
  validateMaterialRefs,
} from '../../../packages/domain/src/skeleton/actions.ts';
import type { MaterialRef, SkeletonProject } from '../../../packages/domain/src/skeleton/types.ts';
import { buildHybridExecutionExportWorkbook } from '../../../packages/infrastructure/src/doc-extract.ts';
import {
  HybridRubricSchema,
  type HybridRubricSchemaDTO,
  type HybridVerdictResultDTO,
  type RetryPolicyDTO,
  type SubmissionResponsesDTO,
  validateRetryPolicy,
} from '../../../packages/rubric-core/src/index.ts';
import {
  type AppEnv,
  authSessionMiddleware,
  parseJsonBody,
  parseQuery,
  requirePlatformRole,
  sendError,
  sendOk,
} from './middleware.ts';

function defaultRetryPolicy(): RetryPolicyDTO {
  return {
    allowRetry: true,
    maxAttempts: null,
    attemptScoreCaps: [],
  };
}

function emptyPreparingSchema(): HybridRubricSchemaDTO {
  return {
    schemaVersion: '2.0',
    scoreStep: 0.5,
    requireOverallComment: true,
    verdictRule: {
      evaluationMode: 'HYBRID',
      requireAllGateItemsPass: true,
      totalTargetScore: 100,
      passScore: 80,
      normalizeToTarget: false,
    },
    defaultRetryPolicy: defaultRetryPolicy(),
    dimensions: [],
  };
}

async function assertCanViewProject(
  repos: V5RepositoryBundle,
  actor: UserRecord,
  projectId: string,
): Promise<SkeletonProject> {
  const project = await repos.projects.findProjectById(projectId);
  if (!project) {
    throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  }
  const [memberRole, isAssignedExpert] = await Promise.all([
    repos.projects.getProjectMemberRole(projectId, actor.id),
    repos.projects.isExpertAssignedOnProject(projectId, actor.id),
  ]);
  const ok = canViewSkeletonProject({
    project,
    userId: actor.id,
    userDeptCode: actor.deptCode,
    platformRole: actor.platformRole,
    isMember: Boolean(memberRole),
    isAssignedExpert,
  });
  if (!ok) {
    throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  }
  return project;
}

function sanitizeExecutionForRole(exec: ReviewExecution, actor: UserRecord): ReviewExecution {
  const hideScores =
    actor.platformRole === 'SYS_ADMIN' || (!exec.isRevoked && exec.lifecycleStatus !== 'COMPLETED');
  if (!hideScores) {
    return exec;
  }
  return {
    ...exec,
    avgScore: null,
    finalScore: null,
    isCapped: null,
    resultSummary: null,
    summaryComment: null,
  };
}

export function registerProjectsAndReviewsRoutes(
  app: Hono<AppEnv>,
  repos: V5RepositoryContext,
): void {
  const requireAuth = authSessionMiddleware(repos);

  // ==================== 3.4 Projects ====================
  app.get('/projects', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const q = parseQuery(c, Query.listProjects);
      const statusFilter = q.status.toUpperCase();
      const keyword = q.keyword.toLowerCase();
      const industryCode = q.industryCode;

      const validStatus =
        statusFilter === 'ACTIVE' || statusFilter === 'COMPLETED' || statusFilter === 'ARCHIVED'
          ? statusFilter
          : undefined;

      const [allRows, memberIds, expertIds] = await Promise.all([
        repos.projects.listProjects(validStatus ? { status: validStatus } : undefined),
        repos.projects.listMemberProjectIds(actor.id),
        repos.projects.listExpertAssignedProjectIds(actor.id),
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
        if (
          keyword &&
          !row.project.name.toLowerCase().includes(keyword) &&
          !row.project.projectCode.toLowerCase().includes(keyword)
        ) {
          return false;
        }
        return true;
      });

      return sendOk(
        c,
        visible.map((row) => ({
          ...row.project,
          ownerName: row.ownerName,
          currentStageName: row.currentStageName,
          activityCount: row.activityCount,
          passedCount: row.passedCount,
        })),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const body = await parseJsonBody(c, Req.createProject);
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

      const owner = await repos.admin.findUserById(ownerId);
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
          },
          clientIp: c.get('clientIp'),
        });
      });

      const created = await repos.projects.findProjectById(projectId);
      return sendOk(c, created!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const projectId = String(c.req.param('projectId'));
      const project = await assertCanViewProject(repos, actor, projectId);

      const [members, stages, rawActivities] = await Promise.all([
        repos.projects.listProjectMembersWithUsers(projectId),
        repos.stages.listStageDefinitions(true),
        repos.activities.listActivitiesByProject(projectId),
      ]);

      const sortedActivities = sortActivitiesByStageAndOrder(rawActivities);
      const enrichedActivities = await Promise.all(
        sortedActivities.map(async (act) => {
          const [spec, execs] = await Promise.all([
            repos.executions.findReviewSpec(act.id),
            repos.executions.listExecutionsByActivity(act.id),
          ]);
          const currentExec = act.currentExecutionId
            ? execs.find((e) => e.id === act.currentExecutionId)
            : execs.find(
                (e) =>
                  !e.isRevoked &&
                  (e.lifecycleStatus === 'PREPARING' || e.lifecycleStatus === 'SCORING'),
              );

          const sanitizedCurrent = currentExec
            ? sanitizeExecutionForRole(currentExec, actor)
            : null;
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
        }),
      );

      const currentStage = stages.find((s) => s.stageCode === project.currentStageCode) ?? null;

      return sendOk(c, {
        project,
        currentStage,
        stages,
        members,
        activities: enrichedActivities,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/projects/:projectId', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const projectId = String(c.req.param('projectId'));
      const project = await repos.projects.findProjectById(projectId);
      if (!project) {
        throw new DomainError('NOT_FOUND', '项目不存在');
      }

      const memberRole = await repos.projects.getProjectMemberRole(projectId, actor.id);
      if (
        actor.platformRole !== 'BIZ_ADMIN' &&
        project.ownerId !== actor.id &&
        memberRole !== 'OWNER'
      ) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或项目负责人可更新项目信息');
      }

      const body = await parseJsonBody(c, Req.updateProject);
      let nextStageCode = body.currentStageCode;
      if (nextStageCode !== undefined && nextStageCode !== null) {
        nextStageCode = String(nextStageCode).trim().toUpperCase();
        const stages = await repos.stages.listStageDefinitions(true);
        if (!stages.some((s) => s.stageCode === nextStageCode)) {
          throw new DomainError('VALIDATION_ERROR', `阶段编码 ${nextStageCode} 不存在`);
        }
      }

      const nextStatus =
        body.status === 'ACTIVE' || body.status === 'COMPLETED' || body.status === 'ARCHIVED'
          ? body.status
          : undefined;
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
          status: nextStatus,
          visibilityScope: nextVis,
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
            status: nextStatus ?? project.status,
          },
          clientIp: c.get('clientIp'),
        });
      });

      const updated = await repos.projects.findProjectById(projectId);
      return sendOk(c, updated!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/projects/:projectId/members', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const projectId = String(c.req.param('projectId'));
      const project = await repos.projects.findProjectById(projectId);
      if (!project) {
        throw new DomainError('NOT_FOUND', '项目不存在');
      }
      const memberRole = await repos.projects.getProjectMemberRole(projectId, actor.id);
      if (
        actor.platformRole !== 'BIZ_ADMIN' &&
        project.ownerId !== actor.id &&
        memberRole !== 'OWNER'
      ) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或项目负责人可维护项目成员');
      }

      const body = await parseJsonBody(c, Req.setProjectMembers);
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
        const u = await repos.admin.findUserById(uid);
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
          clientIp: c.get('clientIp'),
        });
      });

      const updatedMembers = await repos.projects.listProjectMembersWithUsers(projectId);
      return sendOk(c, updatedMembers);
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.4 Activities ====================
  app.post(
    '/projects/:projectId/activities',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const projectId = String(c.req.param('projectId'));
        const project = await repos.projects.findProjectById(projectId);
        if (!project) {
          throw new DomainError('NOT_FOUND', '项目不存在');
        }

        const body = await parseJsonBody(c, Req.createActivity);
        const title = String(body.title ?? '').trim();
        const stageCode = String(body.stageCode ?? '')
          .trim()
          .toUpperCase();
        const activityType =
          body.activityType === 'MONTHLY_AUDIT' || body.activityType === 'CHECKPOINT'
            ? body.activityType
            : 'REVIEW';

        if (!title || !stageCode) {
          throw new DomainError('VALIDATION_ERROR', '活动标题与所属阶段编码不能为空');
        }

        const stages = await repos.stages.listStageDefinitions(false);
        const stage = stages.find((s) => s.stageCode === stageCode);
        if (!stage) {
          throw new DomainError('VALIDATION_ERROR', `未找到启用的阶段定义: ${stageCode}`);
        }

        const dependsOnActivityId = body.dependsOnActivityId
          ? String(body.dependsOnActivityId).trim()
          : null;
        if (dependsOnActivityId) {
          const dep = await repos.activities.findActivityById(dependsOnActivityId);
          if (!dep || dep.projectId !== projectId) {
            throw new DomainError('VALIDATION_ERROR', '前置依赖活动必须属于同一个项目');
          }
        }

        const materials = validateMaterialRefs(Array.isArray(body.materials) ? body.materials : []);
        const existingActivities = await repos.activities.listActivitiesByProject(projectId);
        const sortOrder =
          typeof body.sortOrder === 'number' &&
          Number.isInteger(body.sortOrder) &&
          body.sortOrder >= 1
            ? body.sortOrder
            : existingActivities.filter((a) => a.stageCode === stageCode).length + 1;

        let rubricId: string | null = body.rubricId ? String(body.rubricId).trim() : null;
        let retryPolicy: RetryPolicyDTO = defaultRetryPolicy();

        if (rubricId) {
          const rubric = await repos.rubrics.findRubricById(rubricId);
          if (!rubric) {
            throw new DomainError('NOT_FOUND', '指定的评分体系不存在');
          }
          if (rubric.status !== 'PUBLISHED') {
            throw new DomainError(
              'INVALID_STATE_TRANSITION',
              '只能关联已发布 (PUBLISHED) 状态的评分体系',
            );
          }
          retryPolicy = rubric.schemaJson.defaultRetryPolicy ?? defaultRetryPolicy();
        }

        if (body.retryPolicy !== undefined) {
          const rpCheck = validateRetryPolicy(body.retryPolicy);
          if (!rpCheck.valid || !rpCheck.data) {
            throw new DomainError(
              'VALIDATION_ERROR',
              `再评规则配置无效：${rpCheck.errors.join('；')}`,
            );
          }
          retryPolicy = rpCheck.data;
        }

        const activityId = crypto.randomUUID();
        await repos.runInTx(async (tx) => {
          await tx.activities.createActivity({
            id: activityId,
            projectId,
            activityType,
            stageCode: stage.stageCode,
            stageName: stage.name,
            stageOrder: stage.sortOrder,
            title,
            description: typeof body.description === 'string' ? body.description.trim() : null,
            sortOrder,
            dependsOnActivityId,
            materials,
            createdBy: actor.id,
          });

          if (activityType === 'REVIEW') {
            await tx.executions.upsertReviewSpec({
              activityId,
              rubricId,
              retryPolicy,
            });
          }

          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'ACTIVITY_CREATED',
            targetType: 'ACTIVITY',
            targetId: activityId,
            diffSnapshot: { projectId, activityType, stageCode: stage.stageCode, title, rubricId },
            clientIp: c.get('clientIp'),
          });
        });

        const created = await repos.activities.findActivityById(activityId);
        const spec = await repos.executions.findReviewSpec(activityId);
        return sendOk(c, { ...created!, reviewSpec: spec ?? null });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/activities/:activityId', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const activityId = String(c.req.param('activityId'));
      const activity = await repos.activities.findActivityById(activityId);
      if (!activity) {
        throw new DomainError('NOT_FOUND', '活动不存在');
      }

      const project = await assertCanViewProject(repos, actor, activity.projectId);
      const [reviewSpec, rawExecutions, dependencyActivity] = await Promise.all([
        repos.executions.findReviewSpec(activityId),
        repos.executions.listExecutionsByActivity(activityId),
        activity.dependsOnActivityId
          ? repos.activities.findActivityById(activity.dependsOnActivityId)
          : undefined,
      ]);

      const rubric = reviewSpec?.rubricId
        ? await repos.rubrics.findRubricById(reviewSpec.rubricId)
        : undefined;
      const sanitizedExecutions = await Promise.all(
        rawExecutions.map(async (e) => {
          const experts = await repos.executions.listExecutionAssignmentsWithUsers(e.id);
          return {
            ...sanitizeExecutionForRole(e, actor),
            experts: experts.map((ex) => ({
              id: ex.id,
              userId: ex.userId,
              displayName: ex.displayName,
              deptCode: ex.deptCode,
              industryCode: ex.industryCode,
              assignMode: ex.assignMode,
              status: ex.status,
              replaceReason: ex.replaceReason ?? null,
            })),
          };
        }),
      );

      return sendOk(c, {
        activity,
        project,
        dependencyActivity: dependencyActivity
          ? {
              id: dependencyActivity.id,
              title: dependencyActivity.title,
              status: dependencyActivity.status,
            }
          : null,
        reviewSpec: reviewSpec ?? null,
        rubricMeta: rubric
          ? {
              id: rubric.id,
              code: rubric.code,
              name: rubric.name,
              version: rubric.version,
              status: rubric.status,
            }
          : null,
        executions: sanitizedExecutions,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/activities/:activityId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const activityId = String(c.req.param('activityId'));
      const existing = await repos.activities.findActivityById(activityId);
      if (!existing) {
        throw new DomainError('NOT_FOUND', '活动不存在');
      }

      const body = await parseJsonBody(c, Req.updateActivity);
      let stagePatch: { stageCode: string; stageName: string; stageOrder: number } | undefined;
      if (body.stageCode) {
        const sc = String(body.stageCode).trim().toUpperCase();
        const stages = await repos.stages.listStageDefinitions(false);
        const found = stages.find((s) => s.stageCode === sc);
        if (!found) {
          throw new DomainError('VALIDATION_ERROR', `阶段编码 ${sc} 不存在或未启用`);
        }
        stagePatch = {
          stageCode: found.stageCode,
          stageName: found.name,
          stageOrder: found.sortOrder,
        };
      }

      let dependsOnActivityId = existing.dependsOnActivityId ?? null;
      if (body.dependsOnActivityId !== undefined) {
        if (body.dependsOnActivityId === null || body.dependsOnActivityId === '') {
          dependsOnActivityId = null;
        } else {
          const depId = String(body.dependsOnActivityId).trim();
          if (depId === activityId) {
            throw new DomainError('VALIDATION_ERROR', '活动不能依赖自身');
          }
          const dep = await repos.activities.findActivityById(depId);
          if (!dep || dep.projectId !== existing.projectId) {
            throw new DomainError('VALIDATION_ERROR', '前置依赖活动必须属于同一个项目');
          }
          dependsOnActivityId = depId;
        }
      }

      const materials =
        body.materials !== undefined ? validateMaterialRefs(body.materials) : undefined;

      const currentSpec = await repos.executions.findReviewSpec(activityId);
      let nextRubricId = currentSpec?.rubricId ?? null;
      if (body.rubricId !== undefined) {
        if (body.rubricId === null || body.rubricId === '') {
          nextRubricId = null;
        } else {
          const r = await repos.rubrics.findRubricById(String(body.rubricId).trim());
          if (!r) throw new DomainError('NOT_FOUND', '指定的评分体系不存在');
          if (r.status !== 'PUBLISHED') {
            throw new DomainError(
              'INVALID_STATE_TRANSITION',
              '只能关联已发布 (PUBLISHED) 状态的评分体系',
            );
          }
          nextRubricId = r.id;
        }
      }

      let nextRetryPolicy = currentSpec?.retryPolicy ?? defaultRetryPolicy();
      if (body.retryPolicy !== undefined) {
        const rp = validateRetryPolicy(body.retryPolicy);
        if (!rp.valid || !rp.data) {
          throw new DomainError('VALIDATION_ERROR', `再评规则无效：${rp.errors.join('；')}`);
        }
        nextRetryPolicy = rp.data;
      }

      await repos.runInTx(async (tx) => {
        await tx.activities.updateActivity(activityId, {
          title:
            typeof body.title === 'string' && body.title.trim() ? body.title.trim() : undefined,
          description:
            body.description !== undefined
              ? body.description
                ? String(body.description).trim()
                : null
              : undefined,
          ...stagePatch,
          sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
          dependsOnActivityId,
          materials,
        });

        if (
          existing.activityType === 'REVIEW' &&
          (body.rubricId !== undefined || body.retryPolicy !== undefined)
        ) {
          await tx.executions.upsertReviewSpec({
            activityId,
            rubricId: nextRubricId,
            retryPolicy: nextRetryPolicy,
          });
          if (body.retryPolicy !== undefined) {
            const allExecs = await tx.executions.listExecutionsByActivity(activityId);
            const proj = projectReviewActivityState(allExecs, nextRetryPolicy);
            await tx.activities.updateActivityProjection(
              activityId,
              proj.status,
              proj.currentExecutionId,
            );
          }
        }

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'ACTIVITY_UPDATED',
          targetType: 'ACTIVITY',
          targetId: activityId,
          diffSnapshot: { title: body.title ?? existing.title, rubricId: nextRubricId },
          clientIp: c.get('clientIp'),
        });
      });

      const updated = await repos.activities.findActivityById(activityId);
      const spec = await repos.executions.findReviewSpec(activityId);
      return sendOk(c, { ...updated!, reviewSpec: spec ?? null });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Expert Candidates & Branching Review Executions ====================
  app.get(
    '/activities/:activityId/expert-candidates',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const activityId = String(c.req.param('activityId'));
        const activity = await repos.activities.findActivityById(activityId);
        if (!activity) {
          throw new DomainError('NOT_FOUND', '活动不存在');
        }
        const project = await repos.projects.findProjectById(activity.projectId);
        if (!project) {
          throw new DomainError('NOT_FOUND', '项目不存在');
        }

        const candidates = await repos.executions.listExpertCandidates(project.industryCode);
        return sendOk(c, candidates);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/activities/:activityId/expert-suggestions',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const activityId = String(c.req.param('activityId'));
        const activity = await repos.activities.findActivityById(activityId);
        if (!activity) {
          throw new DomainError('NOT_FOUND', '活动不存在');
        }
        const project = await repos.projects.findProjectById(activity.projectId);
        if (!project) {
          throw new DomainError('NOT_FOUND', '项目不存在');
        }

        const body = await parseJsonBody(c, Req.expertSuggestions);
        const count = Math.max(1, Math.min(20, Number(body.count ?? 2)));
        const excludeSet = new Set(
          Array.isArray(body.excludeUserIds) ? body.excludeUserIds.map(String) : [],
        );

        const candidates = await repos.executions.listExpertCandidates(project.industryCode);
        const suggested = candidates
          .filter((cand) => !excludeSet.has(cand.userId))
          .sort(
            (a, b) => a.pendingCount - b.pendingCount || a.displayName.localeCompare(b.displayName),
          )
          .slice(0, count);

        return sendOk(c, suggested);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/activities/:activityId/executions',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const activityId = String(c.req.param('activityId'));
        const body = await parseJsonBody(c, Req.createExecution);
        const startImmediately = Boolean(body.startImmediately);
        const assignMode =
          body.assignMode === 'SUGGESTED' || body.assignMode === 'CARRY_OVER'
            ? body.assignMode
            : 'MANUAL';
        const expertUserIds: string[] = Array.isArray(body.expertUserIds)
          ? body.expertUserIds.map((x: unknown) => String(x).trim()).filter(Boolean)
          : [];

        const createdResult = await repos.runInTx(async (tx) => {
          const activity = await tx.activities.findActivityByIdForUpdate(activityId);
          if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

          const project = await tx.projects.findProjectById(activity.projectId);
          if (!project) throw new DomainError('NOT_FOUND', '项目不存在');

          const [spec, existingExecutions, dependencyActivity] = await Promise.all([
            tx.executions.findReviewSpec(activityId),
            tx.executions.listExecutionsByActivity(activityId),
            activity.dependsOnActivityId
              ? tx.activities.findActivityById(activity.dependsOnActivityId)
              : undefined,
          ]);

          const retryPolicy = spec?.retryPolicy ?? defaultRetryPolicy();
          const effectiveRubricId =
            body.rubricId !== undefined
              ? body.rubricId
                ? String(body.rubricId).trim()
                : null
              : (spec?.rubricId ?? null);

          let rubricSnapshot: HybridRubricSchemaDTO | undefined = body.rubricSnapshot;
          let sopSnapshot: string = typeof body.sopSnapshot === 'string' ? body.sopSnapshot : '';
          if (!rubricSnapshot && effectiveRubricId) {
            const rubric = await tx.rubrics.findRubricById(effectiveRubricId);
            if (!rubric) throw new DomainError('NOT_FOUND', '指定的评分体系不存在');
            if (rubric.status !== 'PUBLISHED') {
              throw new DomainError(
                'INVALID_STATE_TRANSITION',
                '只能选用已发布 (PUBLISHED) 状态的评分体系',
              );
            }
            rubricSnapshot = rubric.schemaJson;
            if (!body.sopSnapshot) sopSnapshot = rubric.sopMarkdown;
          }

          const experts: UserRecord[] = [];
          for (const uid of expertUserIds) {
            const u = await tx.admin.findUserById(uid);
            if (!u) {
              throw new DomainError('EXPERT_AVOIDANCE_CONFLICT', `未找到指定专家 ${uid}`, 422);
            }
            experts.push(u);
          }

          const plan = prepareNewExecution({
            project,
            activity,
            dependencyActivity,
            retryPolicy,
            existingExecutions,
            rubricSnapshot: rubricSnapshot ?? emptyPreparingSchema(),
            materialsSnapshot: Array.isArray(body.materialsSnapshot)
              ? body.materialsSnapshot
              : undefined,
            experts,
            requestedScoreCap: body.scoreCap !== undefined ? body.scoreCap : undefined,
            startImmediately,
          });

          const executionId = crypto.randomUUID();
          await tx.executions.createExecutionWithExperts({
            execution: {
              id: executionId,
              activityId,
              parentExecutionId: plan.parentExecutionId,
              depth: plan.depth,
              sequenceNo: plan.sequenceNo,
              lifecycleStatus: plan.initialLifecycleStatus,
              outcome: null,
              isRevoked: false,
              rubricId: effectiveRubricId,
              rubricSnapshot: plan.validatedSchema,
              sopSnapshot,
              materialsSnapshot: plan.validatedMaterials,
              scoreCap: plan.scoreCap,
              createdBy: actor.id,
            },
            experts: experts.map((exp) => ({
              id: crypto.randomUUID(),
              userId: exp.id,
              assignMode,
              assignedBy: actor.id,
            })),
          });

          await tx.activities.updateActivityProjection(activityId, 'IN_PROGRESS', executionId);

          if (startImmediately) {
            for (const exp of experts) {
              await tx.notifications.insertNotification({
                id: crypto.randomUUID(),
                recipientId: exp.id,
                category: 'TODO_SCORE',
                title: `待打分：${project.name} · ${activity.title}（第 ${plan.depth} 次）`,
                content: '您已被分配参与本次评审，请查看材料并独立完成填报打分。',
                targetUrl: `/executions/${executionId}/score`,
                refEntityId: executionId,
              });
            }
          }

          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: startImmediately ? 'EXECUTION_STARTED' : 'EXECUTION_CREATED',
            targetType: 'REVIEW_EXECUTION',
            targetId: executionId,
            diffSnapshot: {
              activityId,
              parentExecutionId: plan.parentExecutionId,
              depth: plan.depth,
              sequenceNo: plan.sequenceNo,
              lifecycleStatus: plan.initialLifecycleStatus,
              expertCount: experts.length,
            },
            clientIp: c.get('clientIp'),
          });

          const createdExec = await tx.executions.findExecutionById(executionId);
          const createdAssignments =
            await tx.executions.listExecutionAssignmentsWithUsers(executionId);
          return { execution: createdExec!, experts: createdAssignments };
        });

        return sendOk(c, createdResult);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.patch('/executions/:execId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const execId = String(c.req.param('execId'));
      const body = await parseJsonBody(c, Req.updateExecution);

      const updatedResult = await repos.runInTx(async (tx) => {
        const exec = await tx.executions.findExecutionByIdForUpdate(execId);
        if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');
        if (exec.isRevoked || exec.lifecycleStatus !== 'PREPARING') {
          throw new DomainError(
            'INVALID_STATE_TRANSITION',
            '仅处于「筹备中 (PREPARING)」的执行节点可调整配置',
          );
        }

        const activity = await tx.activities.findActivityById(exec.activityId);
        if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
        const project = await tx.projects.findProjectById(activity.projectId);
        if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

        let nextRubricId = exec.rubricId ?? null;
        let nextRubricSnapshot: HybridRubricSchemaDTO | undefined;
        let nextSopSnapshot: string | undefined =
          typeof body.sopSnapshot === 'string' ? body.sopSnapshot : undefined;

        if (body.rubricId !== undefined) {
          if (body.rubricId === null) {
            nextRubricId = null;
          } else {
            const rubric = await tx.rubrics.findRubricById(String(body.rubricId).trim());
            if (!rubric) throw new DomainError('NOT_FOUND', '指定的评分体系不存在');
            if (rubric.status !== 'PUBLISHED') {
              throw new DomainError(
                'INVALID_STATE_TRANSITION',
                '只能选用已发布 (PUBLISHED) 状态的评分体系',
              );
            }
            nextRubricId = rubric.id;
            nextRubricSnapshot = rubric.schemaJson;
            if (nextSopSnapshot === undefined) nextSopSnapshot = rubric.sopMarkdown;
          }
        }

        if (body.rubricSnapshot !== undefined) {
          const check = HybridRubricSchema.safeParse(body.rubricSnapshot);
          if (!check.valid || !check.data) {
            throw new DomainError(
              'VALIDATION_ERROR',
              `评分体系快照无效：${check.errors.join('；')}`,
            );
          }
          nextRubricSnapshot = check.data;
        }

        const nextMaterials: MaterialRef[] | undefined =
          body.materialsSnapshot !== undefined
            ? validateMaterialRefs(body.materialsSnapshot)
            : undefined;

        let expertsPatch:
          | Array<{
              id: string;
              userId: string;
              assignMode: 'MANUAL' | 'SUGGESTED' | 'CARRY_OVER';
              assignedBy: string;
            }>
          | undefined;
        if (Array.isArray(body.expertUserIds)) {
          const assignMode =
            body.assignMode === 'SUGGESTED' || body.assignMode === 'CARRY_OVER'
              ? body.assignMode
              : 'MANUAL';
          const userIds = body.expertUserIds.map((x: unknown) => String(x).trim()).filter(Boolean);
          const uniqueSet = new Set(userIds);
          if (uniqueSet.size !== userIds.length) {
            throw new DomainError('VALIDATION_ERROR', '专家名单存在重复人员');
          }
          const loadedExperts: UserRecord[] = [];
          for (const uid of userIds) {
            const u = await tx.admin.findUserById(uid);
            if (!u)
              throw new DomainError('EXPERT_AVOIDANCE_CONFLICT', `未找到指定专家 ${uid}`, 422);
            loadedExperts.push(u);
          }
          if (loadedExperts.length > 0) {
            assertExpertsSatisfyAvoidance(loadedExperts, project.industryCode);
          }
          expertsPatch = loadedExperts.map((u) => ({
            id: crypto.randomUUID(),
            userId: u.id,
            assignMode,
            assignedBy: actor.id,
          }));
        }

        await tx.executions.updatePreparingExecution(execId, {
          rubricId: nextRubricId,
          rubricSnapshot: nextRubricSnapshot,
          sopSnapshot: nextSopSnapshot,
          materialsSnapshot: nextMaterials,
          scoreCap: body.scoreCap !== undefined ? body.scoreCap : undefined,
          experts: expertsPatch,
        });

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'EXECUTION_UPDATED',
          targetType: 'REVIEW_EXECUTION',
          targetId: execId,
          diffSnapshot: {
            rubricId: nextRubricId,
            expertCount: expertsPatch?.length,
          },
          clientIp: c.get('clientIp'),
        });

        const updated = await tx.executions.findExecutionById(execId);
        const experts = await tx.executions.listExecutionAssignmentsWithUsers(execId);
        return { execution: updated!, experts };
      });

      return sendOk(c, updatedResult);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/executions/:execId/start',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const execId = String(c.req.param('execId'));

        const started = await repos.runInTx(async (tx) => {
          const exec = await tx.executions.findExecutionByIdForUpdate(execId);
          if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

          const activity = await tx.activities.findActivityByIdForUpdate(exec.activityId);
          if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
          const project = await tx.projects.findProjectById(activity.projectId);
          if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');
          const dependencyActivity = activity.dependsOnActivityId
            ? await tx.activities.findActivityById(activity.dependsOnActivityId)
            : undefined;

          const assignments = await tx.executions.listExecutionAssignments(execId);
          const experts: UserRecord[] = [];
          for (const a of assignments.filter((x) => x.status === 'ASSIGNED')) {
            const u = await tx.admin.findUserById(a.userId);
            if (u) experts.push(u);
          }

          const validSchema = assertCanStartExecution({
            project,
            activity,
            dependencyActivity,
            execution: exec,
            experts,
          });

          await tx.executions.startExecution(execId, {
            rubricSnapshot: validSchema,
            sopSnapshot: exec.sopSnapshot,
            materialsSnapshot: exec.materialsSnapshot,
          });

          for (const exp of experts) {
            await tx.notifications.insertNotification({
              id: crypto.randomUUID(),
              recipientId: exp.id,
              category: 'TODO_SCORE',
              title: `待打分：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
              content: '评审已正式启动，请核对材料与评分标准并完成独立打分。',
              targetUrl: `/executions/${execId}/score`,
              refEntityId: execId,
            });
          }

          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'EXECUTION_STARTED',
            targetType: 'REVIEW_EXECUTION',
            targetId: execId,
            diffSnapshot: {
              activityId: activity.id,
              depth: exec.depth,
              expertCount: experts.length,
            },
            clientIp: c.get('clientIp'),
          });

          return (await tx.executions.findExecutionById(execId))!;
        });

        return sendOk(c, started);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/executions/:execId', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      if (actor.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看评审执行详情');
      }
      const execId = String(c.req.param('execId'));
      const exec = await repos.executions.findExecutionById(execId);
      if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

      const activity = await repos.activities.findActivityById(exec.activityId);
      if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

      const activeAssignment = await repos.executions.findActiveExecutionAssignment(
        execId,
        actor.id,
      );
      if (!activeAssignment) {
        await assertCanViewProject(repos, actor, activity.projectId);
      }

      const project = await repos.projects.findProjectById(activity.projectId);
      const assignments = await repos.executions.listExecutionAssignmentsWithUsers(execId);

      return sendOk(c, {
        execution: sanitizeExecutionForRole(exec, actor),
        activity,
        project,
        experts: assignments.map((a) => ({
          id: a.id,
          userId: a.userId,
          displayName: a.displayName,
          deptCode: a.deptCode,
          industryCode: a.industryCode,
          assignMode: a.assignMode,
          status: a.status,
          replaceReason: a.replaceReason ?? null,
        })),
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Expert Scoring Workspace ====================
  app.get('/executions/:execId/submissions/me', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      if (actor.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止进入专家评分工作台');
      }
      const execId = String(c.req.param('execId'));
      const exec = await repos.executions.findExecutionById(execId);
      if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

      const assignment = await repos.executions.findActiveExecutionAssignment(execId, actor.id);
      if (!assignment) {
        throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效分配专家');
      }

      const activity = await repos.activities.findActivityById(exec.activityId);
      const project = activity
        ? await repos.projects.findProjectById(activity.projectId)
        : undefined;

      let submission = await repos.executions.findActiveExecutionSubmission(execId, actor.id);
      if (!submission && !exec.isRevoked && exec.lifecycleStatus === 'SCORING') {
        const subId = crypto.randomUUID();
        await repos.executions.saveDraftSubmission({
          id: subId,
          executionId: execId,
          expertId: actor.id,
          responses: { items: [] },
          computedTotalScore: null,
          overallComment: '',
        });
        submission = await repos.executions.findActiveExecutionSubmission(execId, actor.id);
      }

      return sendOk(c, {
        execution: {
          id: exec.id,
          activityId: exec.activityId,
          depth: exec.depth,
          sequenceNo: exec.sequenceNo,
          lifecycleStatus: exec.lifecycleStatus,
          isRevoked: exec.isRevoked,
          scoreCap: exec.scoreCap,
          rubricSnapshot: exec.rubricSnapshot,
          sopSnapshot: exec.sopSnapshot,
          materialsSnapshot: exec.materialsSnapshot,
        },
        activity,
        project,
        submission: submission ?? null,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/executions/:execId/submissions/me/draft', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const execId = String(c.req.param('execId'));
      const body = await parseJsonBody(c, Req.submission);
      const responses: SubmissionResponsesDTO = body.responses ?? { items: [] };
      const overallComment = typeof body.overallComment === 'string' ? body.overallComment : '';

      const exec = await repos.executions.findExecutionById(execId);
      if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

      const [assignment, existingSub] = await Promise.all([
        repos.executions.findActiveExecutionAssignment(execId, actor.id),
        repos.executions.findActiveExecutionSubmission(execId, actor.id),
      ]);

      const totals = validateHybridDraftSubmission({
        execution: exec,
        assignment,
        submission: existingSub,
        responses,
      });

      const subId = existingSub?.id ?? crypto.randomUUID();
      await repos.executions.saveDraftSubmission({
        id: subId,
        executionId: execId,
        expertId: actor.id,
        responses,
        computedTotalScore: totals.normalizedScore,
        overallComment,
      });

      const saved = await repos.executions.findActiveExecutionSubmission(execId, actor.id);
      return sendOk(c, saved!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/executions/:execId/submissions/me/submit', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const execId = String(c.req.param('execId'));
      const body = await parseJsonBody(c, Req.submission);
      const responses: SubmissionResponsesDTO = body.responses ?? { items: [] };
      const overallComment = typeof body.overallComment === 'string' ? body.overallComment : '';

      const submitted = await repos.runInTx(async (tx) => {
        const exec = await tx.executions.findExecutionByIdForUpdate(execId);
        if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

        const [assignment, existingSub, activity] = await Promise.all([
          tx.executions.findActiveExecutionAssignment(execId, actor.id),
          tx.executions.findActiveExecutionSubmission(execId, actor.id),
          tx.activities.findActivityById(exec.activityId),
        ]);
        const project = activity
          ? await tx.projects.findProjectById(activity.projectId)
          : undefined;

        const totals = validateAndScoreHybridSubmission({
          execution: exec,
          assignment,
          submission: existingSub,
          responses,
          overallComment,
        });

        const itemMetaMap = new Map(
          exec.rubricSnapshot.dimensions.flatMap((d) =>
            d.items.map((it) => [it.itemId, it] as const),
          ),
        );
        const respMap = new Map(responses.items.map((r) => [r.itemId, r] as const));

        const expandedItems: Array<{
          id: string;
          itemId: string;
          itemType: 'SCORE' | 'PASS_FAIL' | 'THRESHOLD' | 'TEXT';
          categoryTag?: string | null;
          scoreValue?: number | null;
          boolValue?: boolean | null;
          metricValue?: number | null;
          comment: string;
        }> = [];

        for (const [itemId, meta] of itemMetaMap.entries()) {
          const r = respMap.get(itemId);
          expandedItems.push({
            id: crypto.randomUUID(),
            itemId,
            itemType: meta.itemType,
            categoryTag: meta.categoryTag ?? null,
            scoreValue: meta.itemType === 'SCORE' ? (r?.scoreValue ?? null) : null,
            boolValue: meta.itemType === 'PASS_FAIL' ? (r?.passedValue ?? null) : null,
            metricValue: meta.itemType === 'THRESHOLD' ? (r?.metricValue ?? null) : null,
            comment: (r?.comment ?? '').trim(),
          });
        }

        const subId = existingSub?.id ?? crypto.randomUUID();
        await tx.executions.submitExecutionSubmission({
          submissionId: subId,
          executionId: execId,
          expertId: actor.id,
          responses,
          computedTotalScore: totals.normalizedScore,
          overallComment,
          expandedItems,
        });

        // Notify BIZ_ADMIN if all assigned experts have submitted
        const [assignments, subs] = await Promise.all([
          tx.executions.listExecutionAssignments(execId),
          tx.executions.listExecutionSubmissions(execId),
        ]);
        const activeExpertIds = assignments
          .filter((a) => a.status === 'ASSIGNED')
          .map((a) => a.userId);
        const submittedExpertIds = new Set(
          subs.filter((s) => s.status === 'SUBMITTED').map((s) => s.expertId),
        );
        const allSubmitted =
          activeExpertIds.length > 0 && activeExpertIds.every((id) => submittedExpertIds.has(id));

        if (allSubmitted && project && activity) {
          for (const admId of await tx.projects.listActiveBizAdminIds()) {
            await tx.notifications.insertNotification({
              id: crypto.randomUUID(),
              recipientId: admId,
              category: 'TODO_COMPLETE',
              title: `待出分：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
              content: '所有有效分配专家均已提交评审，可执行确定性汇总出分。',
              targetUrl: `/activities/${activity.id}`,
              refEntityId: execId,
            });
          }
        }

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'SUBMISSION_SUBMITTED',
          targetType: 'REVIEW_SUBMISSION',
          targetId: subId,
          diffSnapshot: { executionId: execId, allSubmitted },
          clientIp: c.get('clientIp'),
        });

        return (await tx.executions.findActiveExecutionSubmission(execId, actor.id))!;
      });

      return sendOk(c, submitted);
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Admin Progress, Return, Replace, Complete, Revoke ====================
  app.get(
    '/executions/:execId/progress',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const execId = String(c.req.param('execId'));
        const exec = await repos.executions.findExecutionById(execId);
        if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

        const [assignments, submissions] = await Promise.all([
          repos.executions.listExecutionAssignmentsWithUsers(execId),
          repos.executions.listExecutionSubmissions(execId),
        ]);
        const subMap = new Map(
          submissions.filter((s) => s.status !== 'DISCARDED').map((s) => [s.expertId, s] as const),
        );

        // Strictly NO scores or comments returned here
        return sendOk(c, {
          executionId: exec.id,
          lifecycleStatus: exec.lifecycleStatus,
          isRevoked: exec.isRevoked,
          experts: assignments.map((a) => {
            const sub = subMap.get(a.userId);
            return {
              assignmentId: a.id,
              userId: a.userId,
              username: a.username,
              displayName: a.displayName,
              deptCode: a.deptCode,
              industryCode: a.industryCode,
              assignMode: a.assignMode,
              assignStatus: a.status,
              replaceReason: a.replaceReason ?? null,
              submissionId: sub?.id ?? null,
              submissionStatus: sub?.status ?? null,
              returnCount: sub?.returnCount ?? 0,
              lastReturnReason: sub?.lastReturnReason ?? null,
              submittedAt: sub?.submittedAt ?? null,
            };
          }),
        });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/submissions/:subId/return',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const execId = String(c.req.param('execId'));
        const subId = String(c.req.param('subId'));
        const body = await parseJsonBody(c, Req.reason);
        const reason = String(body.reason ?? '').trim();

        await repos.runInTx(async (tx) => {
          const exec = await tx.executions.findExecutionByIdForUpdate(execId);
          if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

          const sub = await tx.executions.findExecutionSubmissionById(subId, execId);
          assertCanReturnExecutionSubmission(exec, sub, reason);

          await tx.executions.returnSubmissionToDraft(subId, reason);

          const activity = await tx.activities.findActivityById(exec.activityId);
          const project = activity
            ? await tx.projects.findProjectById(activity.projectId)
            : undefined;
          await tx.notifications.insertNotification({
            id: crypto.randomUUID(),
            recipientId: sub!.expertId,
            category: 'SUBMISSION_RETURNED',
            title: `评分被退回修改：${project?.name ?? ''} · ${activity?.title ?? ''}`,
            content: `退回原因：${reason}`,
            targetUrl: `/executions/${execId}/score`,
            refEntityId: execId,
          });

          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'SUBMISSION_RETURNED',
            targetType: 'REVIEW_SUBMISSION',
            targetId: subId,
            reason,
            diffSnapshot: { executionId: execId, expertId: sub!.expertId },
            clientIp: c.get('clientIp'),
          });
        });

        return sendOk(c, { returned: true });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/experts/:userId/replace',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const execId = String(c.req.param('execId'));
        const oldUserId = String(c.req.param('userId'));
        const body = await parseJsonBody(c, Req.replaceExpert);
        const newUserId = String(body.newUserId ?? '').trim();
        const reason = String(body.reason ?? '').trim();

        if (!newUserId) {
          throw new DomainError('VALIDATION_ERROR', '请选择拟替换的新专家 newUserId');
        }

        await repos.runInTx(async (tx) => {
          const exec = await tx.executions.findExecutionByIdForUpdate(execId);
          if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

          const activity = await tx.activities.findActivityById(exec.activityId);
          if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
          const project = await tx.projects.findProjectById(activity.projectId);
          if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

          const [assignments, oldSubmission, newExpert] = await Promise.all([
            tx.executions.listExecutionAssignments(execId),
            tx.executions.findActiveExecutionSubmission(execId, oldUserId),
            tx.admin.findUserById(newUserId),
          ]);

          const oldAssignment = assignments.find(
            (a) => a.userId === oldUserId && a.status === 'ASSIGNED',
          );
          const activeExpertIds = new Set(
            assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
          );

          assertCanReplaceExecutionExpert({
            execution: exec,
            oldAssignment,
            oldSubmission,
            newExpert,
            projectIndustryCode: project.industryCode,
            activeExpertIds,
            reason,
          });

          await tx.executions.replaceExecutionExpert({
            oldAssignmentId: oldAssignment!.id,
            executionId: execId,
            newAssignmentId: crypto.randomUUID(),
            newUserId,
            reason,
            actorId: actor.id,
            discardSubmissionId: oldSubmission?.id,
          });

          await tx.notifications.insertNotification({
            id: crypto.randomUUID(),
            recipientId: oldUserId,
            category: 'EXPERT_REPLACED',
            title: `评审分配已调整：${project.name} · ${activity.title}`,
            content: `调离原因：${reason}`,
            targetUrl: `/projects/${project.id}`,
            refEntityId: execId,
          });
          await tx.notifications.insertNotification({
            id: crypto.randomUUID(),
            recipientId: newUserId,
            category: 'TODO_SCORE',
            title: `待打分（替补分配）：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
            content: '您已被替补分配参与本次评审，请查收材料并完成打分。',
            targetUrl: `/executions/${execId}/score`,
            refEntityId: execId,
          });

          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'EXPERT_REPLACED',
            targetType: 'REVIEW_EXECUTION',
            targetId: execId,
            reason,
            diffSnapshot: { oldUserId, newUserId },
            clientIp: c.get('clientIp'),
          });
        });

        return sendOk(c, { replaced: true });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/complete',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const execId = String(c.req.param('execId'));
        const body = await parseJsonBody(c, Req.completeExecution);
        const summaryComment =
          typeof body.summaryComment === 'string' && body.summaryComment.trim()
            ? body.summaryComment.trim()
            : null;

        const completed = await repos.runInTx(async (tx) => {
          const exec = await tx.executions.findExecutionByIdForUpdate(execId);
          if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

          const activity = await tx.activities.findActivityByIdForUpdate(exec.activityId);
          if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
          const project = await tx.projects.findProjectById(activity.projectId);
          if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

          const [spec, allExecutions, assignments, submissions] = await Promise.all([
            tx.executions.findReviewSpec(exec.activityId),
            tx.executions.listExecutionsByActivity(exec.activityId),
            tx.executions.listExecutionAssignments(execId),
            tx.executions.listExecutionSubmissions(execId),
          ]);

          const retryPolicy = spec?.retryPolicy ?? defaultRetryPolicy();
          const plan = completeReviewExecution({
            execution: exec,
            allExecutions,
            retryPolicy,
            assignments,
            submissions,
          });

          await tx.executions.completeExecution(execId, {
            submittedExpertCount: plan.submittedExpertCount,
            verdict: plan.verdict,
            summaryComment,
            completedBy: actor.id,
          });

          await tx.activities.updateActivityProjection(
            activity.id,
            plan.projectedActivityState.status,
            plan.projectedActivityState.currentExecutionId,
          );

          for (const uid of await tx.projects.getProjectMemberIds(project.id)) {
            await tx.notifications.insertNotification({
              id: crypto.randomUUID(),
              recipientId: uid,
              category: 'EXECUTION_COMPLETED',
              title: `评审结果已出：${project.name} · ${activity.title}（${plan.verdict.passed ? '通过' : '未通过'}）`,
              content:
                plan.verdict.finalScore !== null
                  ? `最终得分 ${plan.verdict.finalScore}，结论：${plan.verdict.outcome}`
                  : `门禁结论：${plan.verdict.outcome}`,
              targetUrl: `/executions/${execId}/result`,
              refEntityId: execId,
            });
          }

          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'EXECUTION_COMPLETED',
            targetType: 'REVIEW_EXECUTION',
            targetId: execId,
            diffSnapshot: {
              activityId: activity.id,
              outcome: plan.outcome,
              finalScore: plan.verdict.finalScore,
              gatePassed: plan.verdict.gatePassed,
              projectedActivityStatus: plan.projectedActivityState.status,
            },
            clientIp: c.get('clientIp'),
          });

          return {
            execution: (await tx.executions.findExecutionById(execId))!,
            verdict: plan.verdict,
            activityStatus: plan.projectedActivityState.status,
          };
        });

        return sendOk(c, completed);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/revoke',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const execId = String(c.req.param('execId'));
        const body = await parseJsonBody(c, Req.reason);
        const reason = String(body.reason ?? '').trim();

        const revoked = await repos.runInTx(async (tx) => {
          const exec = await tx.executions.findExecutionByIdForUpdate(execId);
          if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

          const activity = await tx.activities.findActivityByIdForUpdate(exec.activityId);
          if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
          const project = await tx.projects.findProjectById(activity.projectId);
          if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

          const [spec, allExecutions, assignments] = await Promise.all([
            tx.executions.findReviewSpec(exec.activityId),
            tx.executions.listExecutionsByActivity(exec.activityId),
            tx.executions.listExecutionAssignments(execId),
          ]);

          const retryPolicy = spec?.retryPolicy ?? defaultRetryPolicy();
          const plan = planRevokeOrAbortExecution({
            target: exec,
            allExecutions,
            retryPolicy,
            reason,
          });

          await tx.executions.revokeOrAbortExecution(execId, {
            lifecycleStatus: plan.lifecycleStatus,
            outcome: plan.outcome,
            revokedBy: actor.id,
            reason,
            submittedExpertCount:
              plan.mode === 'ABORT_AND_REVOKE' ? plan.submittedExpertCount : undefined,
            resultSummary: plan.mode === 'ABORT_AND_REVOKE' ? plan.resultSummary : undefined,
          });

          await tx.activities.updateActivityProjection(
            activity.id,
            plan.projectedActivityState.status,
            plan.projectedActivityState.currentExecutionId,
          );

          const recipientSet = new Set<string>([
            ...(await tx.projects.getProjectMemberIds(project.id)),
            ...assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
          ]);
          for (const uid of recipientSet) {
            await tx.notifications.insertNotification({
              id: crypto.randomUUID(),
              recipientId: uid,
              category: 'EXECUTION_REVOKED',
              title: `评审已撤回作废：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
              content: `原因：${reason}（不消耗再评次数，可基于父节点重新发起）`,
              targetUrl: `/activities/${activity.id}`,
              refEntityId: execId,
            });
          }

          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'EXECUTION_REVOKED',
            targetType: 'REVIEW_EXECUTION',
            targetId: execId,
            reason,
            diffSnapshot: {
              mode: plan.mode,
              activityId: activity.id,
              projectedActivityStatus: plan.projectedActivityState.status,
              newCurrentExecutionId: plan.projectedActivityState.currentExecutionId,
            },
            clientIp: c.get('clientIp'),
          });

          return {
            execution: (await tx.executions.findExecutionById(execId))!,
            mode: plan.mode,
            projectedActivityState: plan.projectedActivityState,
          };
        });

        return sendOk(c, revoked);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/executions/:execId/result', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const execId = String(c.req.param('execId'));
      const exec = await repos.executions.findExecutionById(execId);
      if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

      const activity = await repos.activities.findActivityById(exec.activityId);
      if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

      // Deny SYS_ADMIN first, then check project visibility & SCORING blind isolation
      if (actor.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看任何评审分值与专家意见明细');
      }
      const activeAssignment = await repos.executions.findActiveExecutionAssignment(
        execId,
        actor.id,
      );
      if (!activeAssignment) {
        await assertCanViewProject(repos, actor, activity.projectId);
      }
      assertCanViewExecutionScores(actor.platformRole, exec);

      const project = await repos.projects.findProjectById(activity.projectId);
      const summary = exec.resultSummary;

      if (summary && 'abortedBeforeCompletion' in summary && summary.abortedBeforeCompletion) {
        return sendOk(c, {
          execution: exec,
          activity,
          project,
          abortedBeforeCompletion: true,
          revokeReason: exec.revokeReason ?? null,
          verdict: null,
          experts: [],
        });
      }

      const expertSubmissions =
        await repos.executions.listSubmittedExecutionSubmissionsWithUsers(execId);
      return sendOk(c, {
        execution: exec,
        activity,
        project,
        abortedBeforeCompletion: false,
        revokeReason: exec.revokeReason ?? null,
        verdict: summary as HybridVerdictResultDTO,
        experts: expertSubmissions.map((s) => ({
          submissionId: s.id,
          userId: s.expertId,
          displayName: s.displayName,
          deptCode: s.deptCode,
          industryCode: s.industryCode,
          computedTotalScore: s.computedTotalScore,
          overallComment: s.overallComment,
          responses: s.responses,
          submittedAt: s.submittedAt,
        })),
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/executions/:execId/export', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      if (actor.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止导出评审分值明细');
      }
      const execId = String(c.req.param('execId'));
      const exec = await repos.executions.findExecutionById(execId);
      if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

      const activity = await repos.activities.findActivityById(exec.activityId);
      if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

      const project = await assertCanViewProject(repos, actor, activity.projectId);
      assertCanViewExecutionScores(actor.platformRole, exec);

      const summary = exec.resultSummary;
      if (!summary || ('abortedBeforeCompletion' in summary && summary.abortedBeforeCompletion)) {
        throw new DomainError(
          'INVALID_STATE_TRANSITION',
          '该评审在打分完成前已中止撤回，无可导出的汇总成绩表',
        );
      }

      const experts = await repos.executions.listSubmittedExecutionSubmissionsWithUsers(execId);
      const buffer = await buildHybridExecutionExportWorkbook({
        projectName: project.name,
        projectCode: project.projectCode,
        stageName: activity.stageName,
        activityTitle: activity.title,
        depth: exec.depth,
        sequenceNo: exec.sequenceNo,
        rubric: exec.rubricSnapshot,
        verdict: summary as HybridVerdictResultDTO,
        experts: experts.map((e) => ({
          displayName: e.displayName,
          computedTotalScore: e.computedTotalScore ?? null,
          overallComment: e.overallComment,
          responses: e.responses,
        })),
      });

      const fileName = encodeURIComponent(
        `${project.projectCode}_${activity.title}_D${exec.depth}.xlsx`,
      );
      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename*=UTF-8''${fileName}`,
          'Content-Length': String(buffer.length),
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== Notifications & Todos ====================
  app.get('/notifications', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const q = parseQuery(c, Query.notifications);
      const isReadFilter = q.isRead;
      const page = q.page;
      const pageSize = q.pageSize;

      const result = await repos.notifications.listNotifications(
        actor.id,
        isReadFilter,
        page,
        pageSize,
      );
      return sendOk(c, { items: result.items, total: result.total, page, pageSize });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/notifications/:id/read', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const notificationId = String(c.req.param('id'));
      const ownerId = await repos.notifications.findNotificationRecipient(notificationId);
      if (!ownerId || ownerId !== actor.id) {
        throw new DomainError('NOT_FOUND', '通知不存在');
      }
      await repos.notifications.markNotificationRead(notificationId, actor.id);
      return sendOk(c, { read: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/notifications/read-all', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      await repos.notifications.markAllNotificationsRead(actor.id);
      return sendOk(c, { readAll: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/todos/summary', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const unreadNotifications = await repos.notifications.countUnreadNotifications(actor.id);
      const myScoringExecutions =
        actor.platformRole === 'SYS_ADMIN'
          ? []
          : await repos.executions.listMyScoringExecutions(actor.id);

      let waitingOrPreparing: AdminExecutionTodo[] = [];
      let scoringInFlight: AdminExecutionTodo[] = [];

      if (actor.platformRole === 'BIZ_ADMIN') {
        const inFlight = await repos.executions.listInFlightExecutionsForAdmin();
        waitingOrPreparing = inFlight.filter((e) => e.lifecycleStatus === 'PREPARING');
        scoringInFlight = inFlight.filter((e) => e.lifecycleStatus === 'SCORING');
      }

      return sendOk(c, {
        myScoringExecutions,
        waitingOrPreparing,
        scoringInFlight,
        unreadNotifications,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });
}
