import crypto from 'node:crypto';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import type { Hono } from 'hono';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type {
  ProjectRecord,
  ReviewTaskStatus,
  UserRecord,
  VisibilityScope,
} from '../../../packages/domain/src/common/types.ts';
import type { RepositoryBundle, RepositoryContext } from '../../../packages/domain/src/ports/repositories.ts';
import {
  assertCanConfirmNode,
  assertCanSubmitNode,
  computeNodeReactionPlan,
  validateStageDefinitions,
} from '../../../packages/domain/src/process/actions.ts';
import {
  assertCanReplaceExpert,
  assertCanResubmitReview,
  assertCanReturnSubmission,
  assertCanVoidRound,
  computeRoundCompletion,
  prepareStartRound,
  rankSuggestedExperts,
  validateAndScoreSubmission,
} from '../../../packages/domain/src/review/actions.ts';
import { buildRoundExportWorkbook } from '../../../packages/infrastructure/src/doc-extract.ts';
import { resolveArtifactDiskPath, storeContentAddressedArtifact } from '../../../packages/infrastructure/src/storage.ts';
import {
  buildSubmissionValidator,
  calculateItemAverages,
  calculateSubmissionTotal,
  type ScoringRubricSchemaDTO,
  type SubmissionScoresDTO,
} from '../../../packages/rubric-core/src/index.ts';
import {
  type AppEnv,
  authSessionMiddleware,
  getSysConfigValue,
  readJsonBody,
  readUploadedFile,
  requirePlatformRole,
  sendError,
  sendOk,
} from './middleware.ts';

export function registerProcessAndReviewRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  // ==================== 3.5 Stage Definitions ====================
  app.get('/stage-definitions', requireAuth, async (c) => {
    try {
      const includeInactive = c.req.query('includeInactive') === 'true';
      const [stages, bindings, usedCodes] = await Promise.all([
        repos.process.listStageDefinitions(includeInactive),
        repos.process.listStageBindingsWithDisplayNames(),
        repos.process.listUsedStageCodes(),
      ]);
      const usedSet = new Set(usedCodes);
      const maxRev = stages.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 1);

      return sendOk(c, {
        revision: maxRev,
        stages: stages.map((s) => ({
          stageCode: s.stageCode,
          name: s.name,
          sortOrder: s.sortOrder,
          isActive: s.isActive,
          isUsed: usedSet.has(s.stageCode),
          reviews: bindings
            .filter((b) => b.stageCode === s.stageCode)
            .map((b) => ({
              packageCode: b.packageCode,
              displayName: b.displayName ?? b.packageCode,
            })),
        })),
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/stage-definitions', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const { revision, stages } = await readJsonBody(c);

      const [currentRows, usedCodes, pubCodes] = await Promise.all([
        repos.process.listStageDefinitions(true),
        repos.process.listUsedStageCodes(),
        repos.skills.listPublishedRubricPackageCodes(),
      ]);

      const currentRev = currentRows.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 1);
      if (typeof revision === 'number' && revision !== currentRev) {
        throw new DomainError('VERSION_CONFLICT', '项目流程已被其他管理员修改，请刷新后重试');
      }

      const usedSet = new Set(usedCodes);
      const pubSet = new Set(pubCodes);
      const validated = validateStageDefinitions(stages, usedSet, pubSet);
      const nextRev = currentRev + 1;

      await repos.runInTx(async (tx) => {
        await tx.process.replaceStageDefinitions({
          validated,
          existingStageCodes: currentRows.map((r) => r.stageCode),
          usedStageCodes: usedSet,
          nextRevision: nextRev,
          actorId: actor.id,
        });

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'STAGE_DEFINITIONS_CHANGED',
          targetType: 'STAGE_DEFINITION',
          targetId: 'GLOBAL_FLOW',
          diffSnapshot: { revision: nextRev, stageCount: validated.length },
          clientIp: c.get('clientIp'),
        });
      });

      return sendOk(c, { revision: nextRev, stages: validated });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5 Projects & Nodes ====================
  app.get('/projects', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const deptCode = String(c.req.query('deptCode') ?? '').trim();
      const industryCode = String(c.req.query('industryCode') ?? '').trim();
      const status = String(c.req.query('status') ?? '').trim();
      const keyword = String(c.req.query('keyword') ?? '').trim();
      const page = Math.max(1, Number(c.req.query('page') ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') ?? 20)));

      const [rows, memberIds, expertProjectIds] = await Promise.all([
        repos.process.listProjectsWithMeta(),
        repos.process.listMemberProjectIds(user.id),
        repos.process.listExpertAssignedProjectIds(user.id),
      ]);

      const memberSet = new Set(memberIds);
      const expertProjSet = new Set(expertProjectIds);

      const filtered = rows.filter(({ project: p }) => {
        if (!canViewProject(user, p, memberSet.has(p.id), expertProjSet.has(p.id))) return false;
        if (deptCode && p.deptCode !== deptCode) return false;
        if (industryCode && p.industryCode !== industryCode) return false;
        if (status && p.status !== status) return false;
        if (keyword && !p.name.toLowerCase().includes(keyword.toLowerCase()) && !p.projectCode.toLowerCase().includes(keyword.toLowerCase())) {
          return false;
        }
        return true;
      });

      const total = filtered.length;
      const items = filtered.slice((page - 1) * pageSize, page * pageSize).map(({ project: p, ownerName, currentStageName, currentNodeStatus }) => ({
        id: p.id,
        projectCode: p.projectCode,
        name: p.name,
        description: p.description ?? null,
        deptCode: p.deptCode,
        industryCode: p.industryCode,
        ownerId: p.ownerId,
        ownerName: ownerName ?? null,
        currentNodeId: p.currentNodeId ?? null,
        currentStageName: currentStageName ?? null,
        currentNodeStatus: currentNodeStatus ?? null,
        status: p.status,
        visibilityScope: p.visibilityScope,
        createdAt: p.createdAt,
      }));

      return sendOk(c, { items, total, page, pageSize });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const { projectCode, name, description, deptCode, industryCode, ownerId, visibilityScope, memberIds } =
        await readJsonBody(c);
      if (!projectCode || !name || !deptCode || !industryCode || !ownerId) {
        throw new DomainError('VALIDATION_ERROR', '项目编号、名称、部门、行业与负责人为必填');
      }

      const dup = await repos.process.findProjectByCode(String(projectCode).trim());
      if (dup) throw new DomainError('VALIDATION_ERROR', `项目编号 ${projectCode} 已存在`);

      const owner = await repos.admin.findUserById(String(ownerId));
      if (!owner || owner.status !== 'ACTIVE') {
        throw new DomainError('VALIDATION_ERROR', '指定的项目负责人不存在或已禁用');
      }

      const [activeStages, bindings] = await Promise.all([
        repos.process.listStageDefinitions(false),
        repos.process.listStageBindingsWithDisplayNames(),
      ]);
      if (activeStages.length === 0) {
        throw new DomainError('INVALID_STATE_TRANSITION', '当前没有启用的流程节点，无法创建项目');
      }

      const scope: VisibilityScope =
        visibilityScope === 'DEPT_ONLY' || visibilityScope === 'RESTRICTED' ? visibilityScope : 'PUBLIC_INTERNAL';
      const projectId = crypto.randomUUID();

      await repos.runInTx(async (tx) => {
        await tx.process.createProjectWithNodesAndTasks({
          projectId,
          projectCode: String(projectCode).trim(),
          name: String(name).trim(),
          description: description ? String(description).trim() : null,
          deptCode: String(deptCode).trim(),
          industryCode: String(industryCode).trim(),
          ownerId: String(ownerId),
          visibilityScope: scope,
          memberIds: Array.isArray(memberIds) ? (memberIds as string[]) : [],
          stages: activeStages,
          bindings,
        });

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'PROJECT_CREATED',
          targetType: 'PROJECT',
          targetId: projectId,
          diffSnapshot: { projectCode, name, industryCode, nodeCount: activeStages.length },
          clientIp: c.get('clientIp'),
        });
      });

      return sendOk(c, { projectId });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const projectId = String(c.req.param('projectId'));
      const proj = await repos.process.findProjectById(projectId);
      if (!proj) throw new DomainError('NOT_FOUND', '未找到项目');

      const [memberRole, isExpertOnProj] = await Promise.all([
        repos.process.getProjectMemberRole(projectId, user.id),
        repos.process.isExpertAssignedOnProject(projectId, user.id),
      ]);

      if (!canViewProject(user, proj, Boolean(memberRole), isExpertOnProj)) {
        throw new DomainError('NOT_FOUND', '项目不存在或无权访问');
      }

      const [members, nodes, tasks, artifacts] = await Promise.all([
        repos.process.listProjectMembersWithUsers(projectId),
        repos.process.listProjectNodes(projectId),
        repos.process.listTasksWithRoundMetaByProject(projectId),
        repos.artifacts.listArtifactsByProjectWithUsage(projectId),
      ]);

      const hideScores = user.platformRole === 'SYS_ADMIN';

      return sendOk(c, {
        project: {
          id: proj.id,
          projectCode: proj.projectCode,
          name: proj.name,
          description: proj.description ?? null,
          deptCode: proj.deptCode,
          industryCode: proj.industryCode,
          ownerId: proj.ownerId,
          currentNodeId: proj.currentNodeId ?? null,
          status: proj.status,
          visibilityScope: proj.visibilityScope,
          createdAt: proj.createdAt,
          myProjectRole: memberRole ?? null,
        },
        members,
        nodes: nodes.map((n) => ({
          nodeId: n.id,
          stageCode: n.stageCode,
          stageName: n.stageName,
          sortOrder: n.stageOrder,
          status: n.nodeStatus,
          submittedAt: n.submittedAt ?? null,
          completedAt: n.completedAt ?? null,
          reviews: tasks
            .filter((t) => t.nodeId === n.id)
            .map((t) => {
              const maxRounds = t.lockedSchemaJson?.scoringRule?.maxRounds ?? 3;
              return {
                taskId: t.id,
                packageCode: t.packageCode,
                displayName: t.displayName,
                status: t.status,
                usedRounds: t.usedRounds,
                maxRounds,
                lockedVersion: t.lockedVersion ?? null,
                activeRoundId: t.activeRoundId ?? null,
                currentRoundId: t.currentRoundId ?? null,
                latestFinalScore: hideScores ? null : t.latestFinalScore ?? null,
                latestIsPassed: hideScores ? null : t.latestIsPassed ?? null,
              };
            }),
        })),
        artifacts,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/projects/:projectId/members', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const projectId = String(c.req.param('projectId'));
      const proj = await repos.process.findProjectById(projectId);
      if (!proj) throw new DomainError('NOT_FOUND', '未找到项目');

      const isOwner = proj.ownerId === actor.id;
      if (actor.platformRole !== 'BIZ_ADMIN' && !isOwner) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或本项目负责人可维护成员列表');
      }

      const { members } = await readJsonBody(c);
      if (!Array.isArray(members) || members.length === 0) {
        throw new DomainError('VALIDATION_ERROR', '项目至少保留 1 名负责人');
      }
      const owners = members.filter((m: any) => m.role === 'OWNER');
      if (owners.length === 0) {
        throw new DomainError('VALIDATION_ERROR', '必须指定至少 1 位项目负责人 (OWNER)');
      }

      const normalizedMembers = members.map((m: any) => ({
        userId: String(m.userId),
        role: (m.role === 'OWNER' ? 'OWNER' : 'MEMBER') as 'OWNER' | 'MEMBER',
      }));

      await repos.runInTx(async (tx) => {
        await tx.process.replaceProjectMembersAndOwner(projectId, normalizedMembers, owners[0].userId);
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'PROJECT_MEMBERS_CHANGED',
          targetType: 'PROJECT',
          targetId: projectId,
          diffSnapshot: { memberCount: normalizedMembers.length },
          clientIp: c.get('clientIp'),
        });
      });

      return sendOk(c, { updated: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/nodes/:nodeId/submit', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const nodeId = String(c.req.param('nodeId'));
      const body = await readJsonBody(c);

      const node = await repos.process.findNodeById(nodeId);
      if (!node) throw new DomainError('NOT_FOUND', '未找到项目节点');

      const proj = (await repos.process.findProjectById(node.projectId))!;
      const [taskCount, artCount] = await Promise.all([
        repos.process.countTasksByNode(nodeId),
        repos.artifacts.countArtifactsByProject(proj.id),
      ]);

      assertCanSubmitNode(proj, node, taskCount, artCount);

      await repos.runInTx(async (tx) => {
        await tx.process.markNodeInReviewAndTasksWaiting(nodeId, actor.id);

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'NODE_SUBMITTED',
          targetType: 'PROJECT_NODE',
          targetId: nodeId,
          reason: body.comment ?? '提交评审',
          diffSnapshot: { projectId: proj.id, stageCode: node.stageCode },
          clientIp: c.get('clientIp'),
        });

        await tx.audit.enqueueOutboxEvent({
          eventType: 'NODE_SUBMITTED',
          aggregateType: 'PROJECT_NODE',
          aggregateId: nodeId,
          payload: {
            projectId: proj.id,
            projectName: proj.name,
            nodeId,
            stageName: node.stageName,
          },
        });
      });

      return sendOk(c, { nodeId, nodeStatus: 'IN_REVIEW' });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/nodes/:nodeId/confirm', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const nodeId = String(c.req.param('nodeId'));
      const body = await readJsonBody(c);

      const node = await repos.process.findNodeById(nodeId);
      if (!node) throw new DomainError('NOT_FOUND', '未找到项目节点');

      const proj = (await repos.process.findProjectById(node.projectId))!;
      const [taskCount, orderedNodes] = await Promise.all([
        repos.process.countTasksByNode(nodeId),
        repos.process.listProjectNodes(proj.id),
      ]);

      assertCanConfirmNode(proj, node, taskCount);

      const idx = orderedNodes.findIndex((n) => n.id === nodeId);
      const nextNode = idx + 1 < orderedNodes.length ? orderedNodes[idx + 1] : undefined;

      await repos.runInTx(async (tx) => {
        await tx.process.markNodeCompletedAndAdvance({
          projectId: proj.id,
          nodeId,
          nextNodeId: nextNode?.id,
          actorId: actor.id,
        });

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'NODE_COMPLETED',
          targetType: 'PROJECT_NODE',
          targetId: nodeId,
          reason: body.comment ?? '无挂接评审节点确认完成',
          diffSnapshot: { projectId: proj.id, nextNodeId: nextNode?.id ?? null, projectCompleted: !nextNode },
          clientIp: c.get('clientIp'),
        });

        await tx.audit.enqueueOutboxEvent({
          eventType: 'NODE_COMPLETED',
          aggregateType: 'PROJECT_NODE',
          aggregateId: nodeId,
          payload: {
            projectId: proj.id,
            projectName: proj.name,
            stageName: node.stageName,
            projectCompleted: !nextNode,
          },
        });
      });

      return sendOk(c, { nodeId, nodeStatus: 'COMPLETED', nextNodeId: nextNode?.id ?? null });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.5b Review Tasks ====================
  app.get('/tasks/:taskId', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能查看评审任务与分数明细');
      }
      const taskId = String(c.req.param('taskId'));
      const task = await repos.review.findTaskWithContext(taskId);
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const [rounds, lockedRubric, availableVersions] = await Promise.all([
        repos.review.listRoundsByTask(taskId),
        task.rubricPackageId ? repos.skills.findSkillById(task.rubricPackageId) : Promise.resolve(undefined),
        repos.skills.listPublishedByCode(task.packageCode),
      ]);

      const usedRounds = rounds.filter((r) => r.status === 'COMPLETED').length;
      const activeSchema = lockedRubric?.schemaJson ?? availableVersions[0]?.schemaJson ?? null;
      const maxRounds = activeSchema?.scoringRule?.maxRounds ?? 3;

      return sendOk(c, {
        task: {
          taskId: task.id,
          projectId: task.projectId,
          projectCode: task.projectCode,
          projectName: task.projectName,
          projectIndustryCode: task.projectIndustryCode,
          nodeId: task.nodeId,
          stageName: task.stageName,
          nodeStatus: task.nodeStatus,
          packageCode: task.packageCode,
          displayName: task.displayName,
          status: task.status,
          usedRounds,
          maxRounds,
          rubricPackageId: task.rubricPackageId ?? null,
          lockedVersion: lockedRubric?.version ?? null,
          scoringRule: activeSchema?.scoringRule ?? null,
          currentRoundId: task.currentRoundId ?? null,
        },
        availableRubricVersions: availableVersions.map((v) => ({
          id: v.id,
          name: v.name,
          version: v.version,
          publishedAt: v.publishedAt ?? null,
          scoringRule: v.schemaJson.scoringRule,
        })),
        rounds: rounds.map((r) => ({
          roundId: r.id,
          roundNo: r.roundNo,
          status: r.status,
          scoreCap: r.scoreCap,
          passScore: r.passScore,
          avgScore: r.status === 'SCORING' ? null : r.avgScore ?? null,
          finalScore: r.status === 'SCORING' ? null : r.finalScore ?? null,
          isCapped: r.status === 'SCORING' ? null : Boolean(r.isCapped),
          isPassed: r.status === 'SCORING' ? null : r.isPassed ?? null,
          voidReason: r.voidReason ?? null,
          createdAt: r.createdAt,
          completedAt: r.completedAt ?? null,
          voidedAt: r.voidedAt ?? null,
        })),
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/tasks/:taskId/resubmit', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const taskId = String(c.req.param('taskId'));
      const body = await readJsonBody(c);
      const task = await repos.review.findTaskById(taskId);
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      assertCanResubmitReview(task);

      await repos.runInTx(async (tx) => {
        await tx.review.updateTaskStatus(taskId, 'WAITING');
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'REVIEW_RESUBMITTED',
          targetType: 'REVIEW_TASK',
          targetId: taskId,
          reason: body.comment ?? '修改后重新提交评审',
          clientIp: c.get('clientIp'),
        });
      });

      return sendOk(c, { taskId, status: 'WAITING' });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.6 Experts, Rounds, Submissions, Complete, Void ====================
  app.get('/experts', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const industryCode = String(c.req.query('industryCode') ?? '').trim();
      const keyword = String(c.req.query('keyword') ?? '').trim();
      const includeNonExperts = c.req.query('includeNonExperts') === 'true';

      const rows = await repos.review.listExperts(includeNonExperts);
      const filtered = rows.filter((u) => {
        if (industryCode && u.industryCode !== industryCode) return false;
        if (keyword && !u.displayName.toLowerCase().includes(keyword.toLowerCase()) && !u.username.toLowerCase().includes(keyword.toLowerCase())) {
          return false;
        }
        return true;
      });

      return sendOk(c, { items: filtered });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/experts/:userId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const userId = String(c.req.param('userId'));
      const { isExpert } = await readJsonBody(c);
      const row = await repos.admin.findUserById(userId);
      if (!row) throw new DomainError('NOT_FOUND', '未找到人员');

      await repos.runInTx(async (tx) => {
        await tx.review.updateExpertStatus(userId, Boolean(isExpert));
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'EXPERT_POOL_CHANGED',
          targetType: 'SYS_USER',
          targetId: userId,
          diffSnapshot: { displayName: row.displayName, before: row.isExpert, after: Boolean(isExpert) },
          clientIp: c.get('clientIp'),
        });
      });

      return sendOk(c, { userId, isExpert: Boolean(isExpert) });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/tasks/:taskId/expert-candidates', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const taskId = String(c.req.param('taskId'));
      const task = await repos.review.findTaskWithContext(taskId);
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const candidates = await repos.review.listExpertCandidates(task.projectIndustryCode);
      return sendOk(c, { projectIndustryCode: task.projectIndustryCode, candidates });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/tasks/:taskId/expert-suggestions', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const taskId = String(c.req.param('taskId'));
      const { count, excludeUserIds } = await readJsonBody(c);
      const task = await repos.review.findTaskWithContext(taskId);
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const candidates = await repos.review.listExpertCandidates(task.projectIndustryCode);
      const experts = rankSuggestedExperts(candidates, Number(count ?? 3), new Set(Array.isArray(excludeUserIds) ? excludeUserIds : []));
      return sendOk(c, { experts });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/tasks/:taskId/rounds', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const taskId = String(c.req.param('taskId'));
      const { rubricPackageId, expertUserIds, assignMode, artifactIds } = await readJsonBody(c);

      const expertIds: string[] = Array.isArray(expertUserIds) ? expertUserIds : [];
      const requestedArtifactIds = Array.isArray(artifactIds) ? (artifactIds as string[]) : [];
      const roundId = crypto.randomUUID();
      const mode = assignMode === 'SUGGESTED' ? 'SUGGESTED' : 'MANUAL';
      let prepResult!: ReturnType<typeof prepareStartRound>;

      await repos.runInTx(async (tx) => {
        const task = await tx.review.findTaskById(taskId);
        if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

        const proj = (await tx.process.findProjectById(task.projectId))!;
        const targetRubricId = task.rubricPackageId || rubricPackageId;

        const rubric = targetRubricId
          ? await tx.skills.findSkillById(String(targetRubricId))
          : await tx.skills.findLatestPublishedByCode(task.packageCode);
        if (!rubric) {
          throw new DomainError('NOT_FOUND', `评审模板「${task.packageCode}」尚无已发布版本`);
        }

        const [existingRounds, expertUsers, projArtIds] = await Promise.all([
          tx.review.listRoundsByTask(taskId),
          Promise.all(
            expertIds.map(async (uid): Promise<UserRecord> => {
              const u = await tx.admin.findUserById(uid);
              if (!u) throw new DomainError('NOT_FOUND', `未找到专家账号 ${uid}`);
              return u;
            }),
          ),
          tx.artifacts.listProjectArtifactIds(proj.id),
        ]);

        prepResult = prepareStartRound({
          task,
          project: proj,
          rubric,
          existingRounds,
          experts: expertUsers,
          requestedArtifactIds,
          projectArtifactIds: new Set(projArtIds),
          requestedRubricPackageId: rubricPackageId,
        });

        if (!task.rubricPackageId) {
          await tx.review.lockTaskRubricIfUnset(taskId, prepResult.lockedRubricId);
        }

        await tx.review.createRoundWithExpertsAndArtifacts({
          roundId,
          taskId,
          roundNo: prepResult.roundNo,
          rubricPackageId: prepResult.lockedRubricId,
          scoreCap: prepResult.scoreCap,
          passScore: prepResult.passScore,
          createdBy: actor.id,
          assignMode: mode,
          expertIds,
          artifactIds: requestedArtifactIds,
        });

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'ROUND_STARTED',
          targetType: 'REVIEW_ROUND',
          targetId: roundId,
          diffSnapshot: { taskId, roundNo: prepResult.roundNo, scoreCap: prepResult.scoreCap, expertCount: expertIds.length },
          clientIp: c.get('clientIp'),
        });

        await tx.audit.enqueueOutboxEvent({
          eventType: 'ROUND_STARTED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: proj.id,
            projectName: proj.name,
            taskId,
            taskTitle: task.displayName,
            roundId,
            roundNo: prepResult.roundNo,
            expertIds,
          },
        });
      });

      return sendOk(c, { roundId, roundNo: prepResult.roundNo, scoreCap: prepResult.scoreCap });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/rounds/:roundId', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能访问评审详情');
      }
      const roundId = String(c.req.param('roundId'));
      const [round, artifacts] = await Promise.all([
        repos.review.findRoundWithContext(roundId),
        repos.review.listRoundArtifacts(roundId),
      ]);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审记录');

      return sendOk(c, {
        roundId: round.id,
        taskId: round.taskId,
        projectId: round.projectId,
        projectCode: round.projectCode,
        projectName: round.projectName,
        projectIndustryCode: round.projectIndustryCode,
        stageName: round.stageName,
        taskTitle: round.taskTitle,
        roundNo: round.roundNo,
        status: round.status,
        scoreCap: round.scoreCap,
        passScore: round.passScore,
        rubricName: round.rubricName,
        rubricVersion: round.rubricVersion,
        artifacts,
        // Strictly hide scores & comments while SCORING
        finalScore: round.status === 'SCORING' ? null : round.finalScore ?? null,
        isPassed: round.status === 'SCORING' ? null : round.isPassed ?? null,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/rounds/:roundId/submissions/me', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const roundId = String(c.req.param('roundId'));
      const round = await repos.review.findRoundById(roundId);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const assign = await repos.review.findActiveAssignment(roundId, user.id);
      if (!assign) {
        throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的分配专家');
      }

      const rubric = (await repos.skills.findSkillById(round.rubricPackageId))!;
      const schemaJson = rubric.schemaJson;

      let submission = await repos.review.findActiveHumanSubmission(roundId, user.id);
      if (!submission) {
        const initialScores: SubmissionScoresDTO = {
          dimensions: schemaJson.dimensions.map((d) => ({
            dimensionId: d.dimensionId,
            items: d.items.map((it) => ({ itemId: it.itemId, score: it.maxScore, comment: '' })),
          })),
        };
        const subId = crypto.randomUUID();
        await repos.review.createDraftSubmission({
          id: subId,
          roundId,
          reviewerId: user.id,
          scoresJson: initialScores,
        });
        submission = (await repos.review.findActiveHumanSubmission(roundId, user.id))!;
      }

      return sendOk(c, {
        submission,
        rubric: {
          id: rubric.id,
          name: rubric.name,
          version: rubric.version,
          schemaJson,
          sopMarkdown: rubric.sopMarkdown,
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/rounds/:roundId/submissions/me/draft', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const roundId = String(c.req.param('roundId'));
      const { scores, overallComment } = await readJsonBody(c);

      const round = await repos.review.findRoundById(roundId);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');
      if (round.status !== 'SCORING') throw new DomainError('INVALID_STATE_TRANSITION', '本次评审已结束打分');

      const assign = await repos.review.findActiveAssignment(roundId, user.id);
      if (!assign) throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效专家');

      const sub = await repos.review.findActiveHumanSubmission(roundId, user.id);
      if (!sub || sub.status !== 'DRAFT') {
        throw new DomainError('INVALID_STATE_TRANSITION', '评分已提交，不能直接保存草稿');
      }

      const rubric = (await repos.skills.findSkillById(round.rubricPackageId))!;
      const schemaJson = rubric.schemaJson;
      const validator = buildSubmissionValidator(schemaJson);
      const check = validator.validateDraft(scores);
      if (!check.valid) {
        throw new DomainError('VALIDATION_ERROR', check.issues[0]?.message ?? '评分格式不合法', 400, check.issues);
      }

      const draftTotal = calculateSubmissionTotal(schemaJson, scores);
      await repos.review.updateDraftSubmission(sub.id, scores, draftTotal, String(overallComment ?? ''));

      const updated = await repos.review.findActiveHumanSubmission(roundId, user.id);
      return sendOk(c, updated!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/rounds/:roundId/submissions/me/submit', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const roundId = String(c.req.param('roundId'));
      const { scores, overallComment } = await readJsonBody(c);

      let subId = '';

      await repos.runInTx(async (tx) => {
        const round = await tx.review.findRoundByIdForUpdate(roundId);
        if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

        const [task, assign, sub, rubric] = await Promise.all([
          tx.review.findTaskWithContext(round.taskId),
          tx.review.findActiveAssignment(roundId, user.id),
          tx.review.findActiveHumanSubmission(roundId, user.id),
          tx.skills.findSkillById(round.rubricPackageId),
        ]);

        const schemaJson = rubric!.schemaJson;
        const { totalScore } = validateAndScoreSubmission({
          round,
          assignment: assign,
          submission: sub,
          rubricSchema: schemaJson,
          scores,
          overallComment: String(overallComment ?? ''),
        });

        subId = sub ? sub.id : crypto.randomUUID();
        const itemMeta = new Map<string, { dimId: string; maxScore: number; tag?: string }>();
        for (const d of schemaJson.dimensions) {
          for (const it of d.items) {
            itemMeta.set(it.itemId, { dimId: d.dimensionId, maxScore: it.maxScore, tag: it.categoryTag });
          }
        }
        const itemCommentMap = new Map<string, { score: number; comment: string }>();
        for (const d of (scores as SubmissionScoresDTO).dimensions) {
          for (const it of d.items) {
            itemCommentMap.set(it.itemId, { score: it.score, comment: it.comment });
          }
        }

        const normalizedItems = Array.from(itemMeta.entries()).map(([itemId, meta]) => {
          const val = itemCommentMap.get(itemId)!;
          return {
            dimensionId: meta.dimId,
            itemId,
            categoryTag: meta.tag ?? null,
            score: val.score,
            maxScore: meta.maxScore,
            itemComment: val.comment ?? '',
          };
        });

        await tx.review.upsertSubmittedSubmissionAndItems({
          submissionId: subId,
          isUpdate: Boolean(sub),
          roundId,
          projectId: task!.projectId,
          rubricPackageId: round.rubricPackageId,
          reviewerId: user.id,
          scoresJson: scores as SubmissionScoresDTO,
          totalScore,
          overallComment: String(overallComment ?? ''),
          items: normalizedItems,
        });

        const [totalAssigned, totalSubmitted] = await Promise.all([
          tx.review.countAssignedExperts(roundId),
          tx.review.countSubmittedHumanSubmissions(roundId),
        ]);

        await tx.audit.enqueueOutboxEvent({
          eventType: 'SUBMISSION_SUBMITTED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: task!.projectId,
            projectName: task!.projectName,
            taskTitle: task!.displayName,
            roundId,
            roundNo: round.roundNo,
            allSubmitted: totalSubmitted >= totalAssigned,
          },
        });
      });

      const saved = await repos.review.findSubmissionByIdAndRound(subId, roundId);
      return sendOk(c, saved!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/rounds/:roundId/progress', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const roundId = String(c.req.param('roundId'));
      const [round, assignments] = await Promise.all([
        repos.review.findRoundById(roundId),
        repos.review.listRoundAssignmentsWithProgress(roundId),
      ]);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const active = assignments.filter((a) => a.assignStatus === 'ASSIGNED');
      const allSubmitted = active.length > 0 && active.every((a) => a.submissionStatus === 'SUBMITTED');

      // Strictly return progress statuses ONLY — NEVER return scores here!
      return sendOk(c, {
        roundId,
        roundStatus: round.status,
        allSubmitted,
        experts: assignments.map((a) => ({
          assignmentId: a.assignmentId,
          userId: a.userId,
          username: a.username,
          displayName: a.displayName,
          deptCode: a.deptCode,
          industryCode: a.industryCode,
          assignMode: a.assignMode,
          assignStatus: a.assignStatus,
          replaceReason: a.replaceReason ?? null,
          submissionId: a.submissionId ?? null,
          progressStatus: !a.submissionStatus ? 'NOT_STARTED' : a.submissionStatus,
          returnCount: a.returnCount ?? 0,
          lastReturnReason: a.lastReturnReason ?? null,
          submittedAt: a.submittedAt ?? null,
        })),
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/rounds/:roundId/submissions/:submissionId/return', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const roundId = String(c.req.param('roundId'));
      const submissionId = String(c.req.param('submissionId'));
      const body = await readJsonBody(c);
      const reason = String(body.reason ?? '').trim();

      await repos.runInTx(async (tx) => {
        const round = await tx.review.findRoundByIdForUpdate(roundId);
        if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

        const sub = await tx.review.findSubmissionByIdAndRound(submissionId, roundId);
        assertCanReturnSubmission(round, sub, reason);

        const task = (await tx.review.findTaskWithContext(round.taskId))!;
        await tx.review.returnSubmissionToDraft(submissionId, reason);

        // Strictly DO NOT log score values in audit diff_snapshot before round completion!
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'SUBMISSION_RETURNED',
          targetType: 'REVIEW_SUBMISSION',
          targetId: submissionId,
          reason,
          diffSnapshot: {
            roundId,
            expertUserId: sub!.reviewerId,
            previousStatus: 'SUBMITTED',
            newStatus: 'DRAFT',
            returnCount: (sub!.returnCount ?? 0) + 1,
          },
          clientIp: c.get('clientIp'),
        });

        await tx.audit.enqueueOutboxEvent({
          eventType: 'SUBMISSION_RETURNED',
          aggregateType: 'REVIEW_SUBMISSION',
          aggregateId: submissionId,
          payload: {
            projectId: task.projectId,
            projectName: task.projectName,
            taskTitle: task.displayName,
            roundId,
            expertId: sub!.reviewerId,
            reason,
          },
        });
      });

      return sendOk(c, { submissionId, status: 'DRAFT' });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/rounds/:roundId/experts/:userId/replace', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const roundId = String(c.req.param('roundId'));
      const oldUserId = String(c.req.param('userId'));
      const body = await readJsonBody(c);
      const newUserId = String(body.newUserId ?? '');
      const reason = String(body.reason ?? '').trim();

      await repos.runInTx(async (tx) => {
        const round = await tx.review.findRoundByIdForUpdate(roundId);
        if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

        const [task, oldAssign, oldSub, newExpert, allRoundUsers] = await Promise.all([
          tx.review.findTaskWithContext(round.taskId),
          tx.review.findActiveAssignment(roundId, oldUserId),
          tx.review.findActiveHumanSubmission(roundId, oldUserId),
          tx.admin.findUserById(newUserId),
          tx.review.listRoundExpertUserIds(roundId),
        ]);

        assertCanReplaceExpert({
          round,
          oldAssignment: oldAssign,
          oldSubmission: oldSub,
          newExpert,
          projectIndustryCode: task!.projectIndustryCode,
          activeExpertIds: new Set(allRoundUsers),
          reason,
        });

        await tx.review.markExpertReplacedAndAssignReplacement({
          oldAssignmentId: oldAssign!.id,
          roundId,
          newUserId,
          reason,
          actorId: actor.id,
          discardSubmissionId: oldSub?.id,
        });

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'EXPERT_REPLACED',
          targetType: 'REVIEW_ROUND',
          targetId: roundId,
          reason,
          diffSnapshot: { oldUserId, newUserId },
          clientIp: c.get('clientIp'),
        });

        await tx.audit.enqueueOutboxEvent({
          eventType: 'EXPERT_REPLACED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: task!.projectId,
            projectName: task!.projectName,
            taskTitle: task!.displayName,
            roundId,
            roundNo: round.roundNo,
            oldExpertId: oldUserId,
            newExpertId: newUserId,
            reason,
          },
        });
      });

      return sendOk(c, { replaced: true, newUserId });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/rounds/:roundId/complete', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const roundId = String(c.req.param('roundId'));
      const body = await readJsonBody(c);
      const summaryComment = typeof body.summaryComment === 'string' ? body.summaryComment.trim() : null;

      let completion!: ReturnType<typeof computeRoundCompletion>;
      let reactionResult!: ReturnType<typeof computeNodeReactionPlan>;

      await repos.runInTx(async (tx) => {
        const round = await tx.review.findRoundByIdForUpdate(roundId);
        if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

        const task = (await tx.review.findTaskById(round.taskId))!;
        const [proj, rubric, assignments, submissions] = await Promise.all([
          tx.process.findProjectById(task.projectId),
          tx.skills.findSkillById(round.rubricPackageId),
          tx.review.listRoundAssignments(roundId),
          tx.review.listRoundSubmissions(roundId),
        ]);

        const maxRounds = rubric!.schemaJson.scoringRule?.maxRounds ?? 3;
        completion = computeRoundCompletion({
          round,
          assignments,
          submissions,
          maxRounds,
        });

        await tx.review.completeRound(roundId, {
          submittedExpertCount: completion.submittedExpertCount,
          avgScore: completion.result.avgScore,
          finalScore: completion.result.finalScore,
          isCapped: completion.result.capped,
          isPassed: completion.result.passed,
          summaryComment,
          completedBy: actor.id,
        });

        await tx.review.updateTaskStatus(task.id, completion.nextTaskStatus, roundId);

        const [orderedNodes, nodeTaskStatuses, allProjTaskStatuses] = await Promise.all([
          tx.process.listProjectNodes(proj!.id),
          tx.process.listTaskStatusesByNode(task.nodeId),
          tx.process.listTaskStatusesByProject(proj!.id),
        ]);

        reactionResult = computeNodeReactionPlan(
          proj!,
          orderedNodes,
          task.nodeId,
          nodeTaskStatuses,
          allProjTaskStatuses,
        );

        await applyReactionToDb(tx, proj!, task.nodeId, reactionResult, traceId, actor.id, actor.platformRole);

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'ROUND_COMPLETED',
          targetType: 'REVIEW_ROUND',
          targetId: roundId,
          diffSnapshot: {
            avgScore: completion.result.avgScore,
            finalScore: completion.result.finalScore,
            scoreCap: completion.result.scoreCap,
            capped: completion.result.capped,
            passed: completion.result.passed,
            taskStatus: completion.nextTaskStatus,
          },
          clientIp: c.get('clientIp'),
        });

        await tx.audit.enqueueOutboxEvent({
          eventType: 'ROUND_COMPLETED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: proj!.id,
            projectName: proj!.name,
            taskTitle: task.displayName,
            roundId,
            finalScore: completion.result.finalScore,
            passScore: completion.result.passScore,
            isPassed: completion.result.passed,
          },
        });
      });

      return sendOk(c, {
        avgScore: completion.result.avgScore,
        finalScore: completion.result.finalScore,
        scoreCap: completion.result.scoreCap,
        capped: completion.result.capped,
        passScore: completion.result.passScore,
        passed: completion.result.passed,
        taskStatus: completion.nextTaskStatus,
        nodeStatus: reactionResult.newNodeStatus,
        projectStatus: reactionResult.newProjectStatus,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/rounds/:roundId/result', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员无权查看评审分数与结果');
      }
      const payload = await buildRoundResultData(repos, String(c.req.param('roundId')));
      return sendOk(c, payload);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/rounds/:roundId/export', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员无权导出评审结果');
      }
      const data = await buildRoundResultData(repos, String(c.req.param('roundId')));
      const buffer = await buildRoundExportWorkbook({
        projectName: data.projectName,
        projectCode: data.projectCode,
        stageName: data.stageName,
        taskTitle: data.taskTitle,
        roundNo: data.roundNo,
        avgScore: data.avgScore,
        scoreCap: data.scoreCap,
        finalScore: data.finalScore,
        passScore: data.passScore,
        isCapped: data.isCapped,
        isPassed: data.isPassed,
        rubric: data.rubric,
        itemAverages: data.itemAverages,
        experts: data.experts.map((e) => ({
          displayName: e.displayName,
          totalScore: e.totalScore,
          overallComment: e.overallComment,
          scores: e.scores,
        })),
      });

      return new Response(new Uint8Array(buffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${data.projectCode}_${data.taskTitle}_第${data.roundNo}次评审结果.xlsx`)}`,
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/rounds/:roundId/withdraw', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const roundId = String(c.req.param('roundId'));
      const body = await readJsonBody(c);
      const reason = String(body.reason ?? '').trim();

      let restoredTaskStatus: ReviewTaskStatus = 'WAITING';
      let reactionResult!: ReturnType<typeof computeNodeReactionPlan>;

      await repos.runInTx(async (tx) => {
        const round = await tx.review.findRoundByIdForUpdate(roundId);
        if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

        const task = (await tx.review.findTaskById(round.taskId))!;
        const [proj, orderedNodes] = await Promise.all([
          tx.process.findProjectById(task.projectId),
          tx.process.listProjectNodes(task.projectId),
        ]);

        const nodeIdx = orderedNodes.findIndex((n) => n.id === task.nodeId);
        const node = orderedNodes[nodeIdx];
        const nextNode = nodeIdx + 1 < orderedNodes.length ? orderedNodes[nodeIdx + 1] : undefined;

        assertCanVoidRound({
          task,
          round,
          node,
          nextNode,
          reason,
        });

        const [prevRoundId, assignedExpertIds] = await Promise.all([
          tx.review.findLatestOtherCompletedRound(task.id, roundId),
          tx.review.listActiveRoundExpertUserIds(roundId),
        ]);

        restoredTaskStatus = prevRoundId ? 'FAILED' : 'WAITING';
        const restoredCurrentRoundId = prevRoundId ?? null;

        await tx.review.voidRound(roundId, actor.id, reason);
        await tx.review.updateTaskStatus(task.id, restoredTaskStatus, restoredCurrentRoundId);

        const [nodeTaskStatuses, allProjTaskStatuses] = await Promise.all([
          tx.process.listTaskStatusesByNode(task.nodeId),
          tx.process.listTaskStatusesByProject(proj!.id),
        ]);

        reactionResult = computeNodeReactionPlan(
          proj!,
          orderedNodes,
          task.nodeId,
          nodeTaskStatuses,
          allProjTaskStatuses,
        );

        await applyReactionToDb(tx, proj!, task.nodeId, reactionResult, traceId, actor.id, actor.platformRole);

        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'ROUND_VOIDED',
          targetType: 'REVIEW_ROUND',
          targetId: roundId,
          reason,
          diffSnapshot: {
            roundId,
            roundNo: round.roundNo,
            previousStatus: 'COMPLETED',
            avgScore: round.avgScore,
            finalScore: round.finalScore,
            isPassed: Boolean(round.isPassed),
            taskStatusBefore: task.status,
            taskStatusAfter: restoredTaskStatus,
            currentRoundAfter: restoredCurrentRoundId,
          },
          clientIp: c.get('clientIp'),
        });

        await tx.audit.enqueueOutboxEvent({
          eventType: 'ROUND_VOIDED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: proj!.id,
            projectName: proj!.name,
            taskTitle: task.displayName,
            roundId,
            roundNo: round.roundNo,
            reason,
            expertIds: assignedExpertIds,
          },
        });
      });

      return sendOk(c, {
        roundId,
        roundStatus: 'VOIDED',
        taskStatus: restoredTaskStatus,
        nodeStatus: reactionResult.newNodeStatus,
        projectStatus: reactionResult.newProjectStatus,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.7 Artifacts, Jobs, Notifications ====================
  app.post('/artifacts/upload', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const { file, buffer, fields } = await readUploadedFile(c, 100 * 1024 * 1024);
      const projectId = String(fields.projectId ?? '').trim();
      if (!projectId) throw new DomainError('VALIDATION_ERROR', '缺少 projectId');
      if (!file || !buffer) throw new DomainError('VALIDATION_ERROR', '请选择需要上传的文件');

      const proj = await repos.process.findProjectById(projectId);
      if (!proj) throw new DomainError('NOT_FOUND', '未找到目标项目');

      const memberRole = await repos.process.getProjectMemberRole(projectId, actor.id);
      if (actor.platformRole !== 'BIZ_ADMIN' && !memberRole) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或本项目成员可以上传评审材料');
      }

      const [maxSizeMb, allowedExts] = await Promise.all([
        getSysConfigValue<number>(repos, 'upload.maxSizeMb', 50),
        getSysConfigValue<string[]>(repos, 'upload.allowedExts', [
          '.pdf',
          '.docx',
          '.pptx',
          '.xlsx',
          '.csv',
          '.txt',
          '.md',
          '.png',
          '.jpg',
        ]),
      ]);

      const originalName = file.name;
      const stored = storeContentAddressedArtifact({
        originalName,
        buffer,
        allowedExts,
        maxSizeMb,
      });

      const artifactId = crypto.randomUUID();
      await repos.artifacts.createArtifact({
        id: artifactId,
        projectId,
        fileName: originalName,
        fileExt: stored.fileExt,
        mimeType: file.type || 'application/octet-stream',
        fileSizeBytes: stored.fileSizeBytes,
        fileHash: stored.fileHash,
        storageUri: stored.storageUri,
        uploadedBy: actor.id,
      });

      return sendOk(c, {
        artifactId,
        fileName: originalName,
        fileExt: stored.fileExt,
        fileSizeBytes: stored.fileSizeBytes,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/artifacts/:artifactId/download', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const artifactId = String(c.req.param('artifactId'));
      const art = await repos.artifacts.findArtifactById(artifactId);
      if (!art) throw new DomainError('NOT_FOUND', '未找到材料文件');

      const [memberRole, isRoundExpert] = await Promise.all([
        repos.process.getProjectMemberRole(art.projectId, user.id),
        repos.artifacts.isExpertAssignedOnArtifact(artifactId, user.id),
      ]);

      if (user.platformRole !== 'BIZ_ADMIN' && !memberRole && !isRoundExpert) {
        throw new DomainError('FORBIDDEN_ROLE', '无权下载该评审材料');
      }

      const diskPath = resolveArtifactDiskPath(art.storageUri);
      if (!fs.existsSync(diskPath)) {
        throw new DomainError('NOT_FOUND', '物理文件不存在或已被归档清理');
      }

      const webStream = Readable.toWeb(fs.createReadStream(diskPath)) as ReadableStream;
      return new Response(webStream, {
        status: 200,
        headers: {
          'Content-Type': art.mimeType || 'application/octet-stream',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(art.fileName)}`,
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/jobs/:jobId', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const jobId = Number(c.req.param('jobId'));
      const job = await repos.jobs.findJobById(jobId);
      if (!job) throw new DomainError('NOT_FOUND', '未找到后台作业');
      if (user.platformRole !== 'SYS_ADMIN' && job.createdBy && job.createdBy !== user.id) {
        throw new DomainError('FORBIDDEN_ROLE', '无权查看他人提交的后台作业');
      }
      return sendOk(c, {
        jobId: job.id,
        jobType: job.jobType,
        status: job.status,
        result: job.resultJson ? JSON.parse(job.resultJson) : null,
        errorMessage: job.lastError ?? null,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/notifications', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const isReadParam = c.req.query('isRead');
      const isReadFilter = isReadParam === 'true' ? true : isReadParam === 'false' ? false : undefined;
      const page = Math.max(1, Number(c.req.query('page') ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') ?? 20)));

      const result = await repos.jobs.listNotifications(user.id, isReadFilter, page, pageSize);
      return sendOk(c, {
        items: result.items,
        total: result.total,
        page,
        pageSize,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/notifications/:notificationId/read', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const id = String(c.req.param('notificationId'));
      const recipientId = await repos.jobs.findNotificationRecipient(id);
      if (!recipientId) throw new DomainError('NOT_FOUND', '未找到通知');
      if (recipientId !== user.id) throw new DomainError('FORBIDDEN_ROLE', '无权操作他人通知');
      await repos.jobs.markNotificationRead(id);
      return sendOk(c, { read: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/notifications/read-all', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      await repos.jobs.markAllNotificationsRead(user.id);
      return sendOk(c, { readAll: true });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // Actionable todos summary for current user's dashboard
  app.get('/todos/summary', requireAuth, async (c) => {
    try {
      const user = c.get('currentUser')!;
      const myScoringRounds = await repos.review.listMyScoringRounds(user.id);

      let waitingTasks: any[] = [];
      let readyToCompleteRounds: any[] = [];

      if (user.platformRole === 'BIZ_ADMIN') {
        const [waiting, scoringRounds] = await Promise.all([
          repos.review.listWaitingTasksForAdmin(),
          repos.review.listScoringRoundsWithCounts(),
        ]);
        waitingTasks = waiting;
        readyToCompleteRounds = scoringRounds.map((r) => ({
          ...r,
          allSubmitted: r.expertTotal > 0 && r.expertSubmitted >= r.expertTotal,
        }));
      }

      return sendOk(c, {
        myScoringRounds,
        waitingTasks,
        readyToCompleteRounds,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });
}

async function buildRoundResultData(repos: RepositoryContext, roundId: string) {
  const round = await repos.review.findRoundWithContext(roundId);
  if (!round) throw new DomainError('NOT_FOUND', '未找到评审记录');

  if (round.status === 'SCORING') {
    throw new DomainError('SCORING_IN_PROGRESS', '专家仍在打分中，出分前不可查看得分结果或导出');
  }

  const [rubricRow, experts] = await Promise.all([
    repos.skills.findSkillById(round.rubricPackageId),
    repos.review.listSubmittedHumanSubmissionsWithUsers(roundId),
  ]);
  const rubric: ScoringRubricSchemaDTO = rubricRow!.schemaJson;

  const { itemAverages, dimensionAverages } = calculateItemAverages(
    rubric,
    experts.map((e) => e.scores),
  );

  return {
    roundId: round.id,
    taskId: round.taskId,
    projectId: round.projectId,
    projectCode: round.projectCode,
    projectName: round.projectName,
    stageName: round.stageName,
    taskTitle: round.taskTitle,
    roundNo: round.roundNo,
    status: round.status,
    avgScore: round.avgScore as number,
    scoreCap: round.scoreCap,
    finalScore: round.finalScore as number,
    passScore: round.passScore,
    isCapped: Boolean(round.isCapped),
    isPassed: Boolean(round.isPassed),
    summaryComment: (round.summaryComment ?? null) as string | null,
    voidReason: (round.voidReason ?? null) as string | null,
    completedAt: (round.completedAt ?? null) as string | null,
    rubricName: rubricRow!.name,
    rubricVersion: rubricRow!.version,
    rubric,
    itemAverages,
    dimensionAverages,
    experts,
  };
}

async function applyReactionToDb(
  tx: RepositoryBundle,
  proj: ProjectRecord,
  nodeId: string,
  plan: ReturnType<typeof computeNodeReactionPlan>,
  traceId: string,
  actorId: string,
  actorRole: string,
): Promise<void> {
  await tx.process.applyNodeReaction({
    projectId: proj.id,
    nodeId,
    newNodeStatus: plan.newNodeStatus,
    nextNodePatch: plan.nextNodePatch,
    newProjectStatus: plan.newProjectStatus,
    newCurrentNodeId: plan.newCurrentNodeId,
  });

  if (plan.auditAction) {
    await tx.audit.recordAuditLog({
      traceId,
      actorId,
      actorRole,
      action: plan.auditAction,
      targetType: plan.auditAction === 'NODE_COMPLETED' ? 'PROJECT_NODE' : 'PROJECT',
      targetId: plan.auditAction === 'NODE_COMPLETED' ? nodeId : proj.id,
      diffSnapshot: { newProjectStatus: plan.newProjectStatus, newNodeStatus: plan.newNodeStatus },
    });

    const stageName = await tx.process.getNodeStageName(nodeId);
    await tx.audit.enqueueOutboxEvent({
      eventType: plan.auditAction,
      aggregateType: 'PROJECT',
      aggregateId: proj.id,
      payload: {
        projectId: proj.id,
        projectName: proj.name,
        stageName,
        projectCompleted: plan.newProjectStatus === 'COMPLETED',
      },
    });
  }
}

function canViewProject(user: UserRecord, proj: ProjectRecord, isMember: boolean, isExpert: boolean): boolean {
  if (user.platformRole === 'SYS_ADMIN' || user.platformRole === 'BIZ_ADMIN') return true;
  if (isMember || isExpert) return true;
  if (proj.visibilityScope === 'PUBLIC_INTERNAL') return true;
  if (proj.visibilityScope === 'DEPT_ONLY') return proj.deptCode === user.deptCode;
  return false;
}
