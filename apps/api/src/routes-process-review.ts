import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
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
  type AuthedRequest,
  authSessionMiddleware,
  getSysConfigValue,
  requirePlatformRole,
  sendError,
  sendOk,
} from './middleware.ts';

const uploadMem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } });

export function createProcessAndReviewRouter(repos: RepositoryContext): Router {
  const router = Router();
  const requireAuth = authSessionMiddleware(repos);

  // ==================== 3.5 Stage Definitions ====================
  router.get('/stage-definitions', requireAuth, async (req, res) => {
    try {
      const includeInactive = req.query.includeInactive === 'true';
      const [stages, bindings, usedCodes] = await Promise.all([
        repos.process.listStageDefinitions(includeInactive),
        repos.process.listStageBindingsWithDisplayNames(),
        repos.process.listUsedStageCodes(),
      ]);
      const usedSet = new Set(usedCodes);
      const maxRev = stages.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 1);

      sendOk(req, res, {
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
      sendError(req, res, err);
    }
  });

  router.put('/stage-definitions', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const { revision, stages } = req.body ?? {};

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
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { revision: nextRev, stages: validated });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // ==================== 3.5 Projects & Nodes ====================
  router.get('/projects', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const deptCode = String(req.query.deptCode ?? '').trim();
      const industryCode = String(req.query.industryCode ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const keyword = String(req.query.keyword ?? '').trim();
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));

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

      sendOk(req, res, { items, total, page, pageSize });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/projects', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const { projectCode, name, description, deptCode, industryCode, ownerId, visibilityScope, memberIds } = req.body ?? {};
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
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { projectId });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/projects/:projectId', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const projectId = String(req.params.projectId);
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

      sendOk(req, res, {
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
      sendError(req, res, err);
    }
  });

  router.put('/projects/:projectId/members', requireAuth, async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const projectId = String(req.params.projectId);
      const proj = await repos.process.findProjectById(projectId);
      if (!proj) throw new DomainError('NOT_FOUND', '未找到项目');

      const isOwner = proj.ownerId === actor.id;
      if (actor.platformRole !== 'BIZ_ADMIN' && !isOwner) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或本项目负责人可维护成员列表');
      }

      const { members } = req.body ?? {};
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
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { updated: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/nodes/:nodeId/submit', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const nodeId = String(req.params.nodeId);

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
          reason: req.body?.comment ?? '提交评审',
          diffSnapshot: { projectId: proj.id, stageCode: node.stageCode },
          clientIp: req.ip,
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

      sendOk(req, res, { nodeId, nodeStatus: 'IN_REVIEW' });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/nodes/:nodeId/confirm', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const nodeId = String(req.params.nodeId);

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
          reason: req.body?.comment ?? '无挂接评审节点确认完成',
          diffSnapshot: { projectId: proj.id, nextNodeId: nextNode?.id ?? null, projectCompleted: !nextNode },
          clientIp: req.ip,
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

      sendOk(req, res, { nodeId, nodeStatus: 'COMPLETED', nextNodeId: nextNode?.id ?? null });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // ==================== 3.5b Review Tasks ====================
  router.get('/tasks/:taskId', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能查看评审任务与分数明细');
      }
      const taskId = String(req.params.taskId);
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

      sendOk(req, res, {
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
      sendError(req, res, err);
    }
  });

  router.post('/tasks/:taskId/resubmit', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const taskId = String(req.params.taskId);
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
          reason: req.body?.comment ?? '修改后重新提交评审',
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { taskId, status: 'WAITING' });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // ==================== 3.6 Experts, Rounds, Submissions, Complete, Void ====================
  router.get('/experts', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const industryCode = String(req.query.industryCode ?? '').trim();
      const keyword = String(req.query.keyword ?? '').trim();
      const includeNonExperts = req.query.includeNonExperts === 'true';

      const rows = await repos.review.listExperts(includeNonExperts);
      const filtered = rows.filter((u) => {
        if (industryCode && u.industryCode !== industryCode) return false;
        if (keyword && !u.displayName.toLowerCase().includes(keyword.toLowerCase()) && !u.username.toLowerCase().includes(keyword.toLowerCase())) {
          return false;
        }
        return true;
      });

      sendOk(req, res, { items: filtered });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/experts/:userId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const userId = String(req.params.userId);
      const { isExpert } = req.body ?? {};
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
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { userId, isExpert: Boolean(isExpert) });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/tasks/:taskId/expert-candidates', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const taskId = String(req.params.taskId);
      const task = await repos.review.findTaskWithContext(taskId);
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const candidates = await repos.review.listExpertCandidates(task.projectIndustryCode);
      sendOk(req, res, { projectIndustryCode: task.projectIndustryCode, candidates });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/tasks/:taskId/expert-suggestions', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const taskId = String(req.params.taskId);
      const { count, excludeUserIds } = req.body ?? {};
      const task = await repos.review.findTaskWithContext(taskId);
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const candidates = await repos.review.listExpertCandidates(task.projectIndustryCode);
      const experts = rankSuggestedExperts(candidates, Number(count ?? 3), new Set(Array.isArray(excludeUserIds) ? excludeUserIds : []));
      sendOk(req, res, { experts });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/tasks/:taskId/rounds', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const taskId = String(req.params.taskId);
      const { rubricPackageId, expertUserIds, assignMode, artifactIds } = req.body ?? {};

      const task = await repos.review.findTaskById(taskId);
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const proj = (await repos.process.findProjectById(task.projectId))!;
      const targetRubricId = task.rubricPackageId || rubricPackageId;

      const rubric = targetRubricId
        ? await repos.skills.findSkillById(String(targetRubricId))
        : await repos.skills.findLatestPublishedByCode(task.packageCode);
      if (!rubric) {
        throw new DomainError('NOT_FOUND', `评审模板「${task.packageCode}」尚无已发布版本`);
      }

      const expertIds: string[] = Array.isArray(expertUserIds) ? expertUserIds : [];
      const [existingRounds, expertUsers, projArtIds] = await Promise.all([
        repos.review.listRoundsByTask(taskId),
        Promise.all(
          expertIds.map(async (uid): Promise<UserRecord> => {
            const u = await repos.admin.findUserById(uid);
            if (!u) throw new DomainError('NOT_FOUND', `未找到专家账号 ${uid}`);
            return u;
          }),
        ),
        repos.artifacts.listProjectArtifactIds(proj.id),
      ]);

      const requestedArtifactIds = Array.isArray(artifactIds) ? (artifactIds as string[]) : [];
      const prep = prepareStartRound({
        task,
        project: proj,
        rubric,
        existingRounds,
        experts: expertUsers,
        requestedArtifactIds,
        projectArtifactIds: new Set(projArtIds),
        requestedRubricPackageId: rubricPackageId,
      });

      const roundId = crypto.randomUUID();
      const mode = assignMode === 'SUGGESTED' ? 'SUGGESTED' : 'MANUAL';

      await repos.runInTx(async (tx) => {
        if (!task.rubricPackageId) {
          await tx.review.lockTaskRubricIfUnset(taskId, prep.lockedRubricId);
        }

        await tx.review.createRoundWithExpertsAndArtifacts({
          roundId,
          taskId,
          roundNo: prep.roundNo,
          rubricPackageId: prep.lockedRubricId,
          scoreCap: prep.scoreCap,
          passScore: prep.passScore,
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
          diffSnapshot: { taskId, roundNo: prep.roundNo, scoreCap: prep.scoreCap, expertCount: expertIds.length },
          clientIp: req.ip,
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
            roundNo: prep.roundNo,
            expertIds,
          },
        });
      });

      sendOk(req, res, { roundId, roundNo: prep.roundNo, scoreCap: prep.scoreCap });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/rounds/:roundId', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能访问评审详情');
      }
      const roundId = String(req.params.roundId);
      const [round, artifacts] = await Promise.all([
        repos.review.findRoundWithContext(roundId),
        repos.review.listRoundArtifacts(roundId),
      ]);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审记录');

      sendOk(req, res, {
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
      sendError(req, res, err);
    }
  });

  router.get('/rounds/:roundId/submissions/me', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const roundId = String(req.params.roundId);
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

      sendOk(req, res, {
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
      sendError(req, res, err);
    }
  });

  router.put('/rounds/:roundId/submissions/me/draft', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const roundId = String(req.params.roundId);
      const { scores, overallComment } = req.body ?? {};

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
      sendOk(req, res, updated!);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/rounds/:roundId/submissions/me/submit', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const roundId = String(req.params.roundId);
      const { scores, overallComment } = req.body ?? {};

      const round = await repos.review.findRoundById(roundId);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const [task, assign, sub, rubric] = await Promise.all([
        repos.review.findTaskWithContext(round.taskId),
        repos.review.findActiveAssignment(roundId, user.id),
        repos.review.findActiveHumanSubmission(roundId, user.id),
        repos.skills.findSkillById(round.rubricPackageId),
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

      const subId = sub ? sub.id : crypto.randomUUID();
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

      await repos.runInTx(async (tx) => {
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
      sendOk(req, res, saved!);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/rounds/:roundId/progress', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const roundId = String(req.params.roundId);
      const [round, assignments] = await Promise.all([
        repos.review.findRoundById(roundId),
        repos.review.listRoundAssignmentsWithProgress(roundId),
      ]);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const active = assignments.filter((a) => a.assignStatus === 'ASSIGNED');
      const allSubmitted = active.length > 0 && active.every((a) => a.submissionStatus === 'SUBMITTED');

      // Strictly return progress statuses ONLY — NEVER return scores here!
      sendOk(req, res, {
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
      sendError(req, res, err);
    }
  });

  router.post('/rounds/:roundId/submissions/:submissionId/return', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const roundId = String(req.params.roundId);
      const submissionId = String(req.params.submissionId);
      const reason = String(req.body?.reason ?? '').trim();

      const [round, sub] = await Promise.all([
        repos.review.findRoundById(roundId),
        repos.review.findSubmissionByIdAndRound(submissionId, roundId),
      ]);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      assertCanReturnSubmission(round, sub, reason);

      const task = (await repos.review.findTaskWithContext(round.taskId))!;

      await repos.runInTx(async (tx) => {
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
          clientIp: req.ip,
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

      sendOk(req, res, { submissionId, status: 'DRAFT' });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/rounds/:roundId/experts/:userId/replace', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const roundId = String(req.params.roundId);
      const oldUserId = String(req.params.userId);
      const newUserId = String(req.body?.newUserId ?? '');
      const reason = String(req.body?.reason ?? '').trim();

      const round = await repos.review.findRoundById(roundId);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const [task, oldAssign, oldSub, newExpert, allRoundUsers] = await Promise.all([
        repos.review.findTaskWithContext(round.taskId),
        repos.review.findActiveAssignment(roundId, oldUserId),
        repos.review.findActiveHumanSubmission(roundId, oldUserId),
        repos.admin.findUserById(newUserId),
        repos.review.listRoundExpertUserIds(roundId),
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

      await repos.runInTx(async (tx) => {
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
          clientIp: req.ip,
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

      sendOk(req, res, { replaced: true, newUserId });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/rounds/:roundId/complete', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const roundId = String(req.params.roundId);
      const summaryComment = typeof req.body?.summaryComment === 'string' ? req.body.summaryComment.trim() : null;

      const round = await repos.review.findRoundById(roundId);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const task = (await repos.review.findTaskById(round.taskId))!;
      const [proj, rubric, assignments, submissions] = await Promise.all([
        repos.process.findProjectById(task.projectId),
        repos.skills.findSkillById(round.rubricPackageId),
        repos.review.listRoundAssignments(roundId),
        repos.review.listRoundSubmissions(roundId),
      ]);

      const maxRounds = rubric!.schemaJson.scoringRule?.maxRounds ?? 3;
      const completion = computeRoundCompletion({
        round,
        assignments,
        submissions,
        maxRounds,
      });

      let reactionResult: ReturnType<typeof computeNodeReactionPlan> | null = null;

      await repos.runInTx(async (tx) => {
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

        // Same-transaction Process reaction (OnReviewTaskResultChanged)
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
          clientIp: req.ip,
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

      sendOk(req, res, {
        avgScore: completion.result.avgScore,
        finalScore: completion.result.finalScore,
        scoreCap: completion.result.scoreCap,
        capped: completion.result.capped,
        passScore: completion.result.passScore,
        passed: completion.result.passed,
        taskStatus: completion.nextTaskStatus,
        nodeStatus: reactionResult!.newNodeStatus,
        projectStatus: reactionResult!.newProjectStatus,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/rounds/:roundId/result', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员无权查看评审分数与结果');
      }
      const payload = await buildRoundResultData(repos, String(req.params.roundId));
      sendOk(req, res, payload);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/rounds/:roundId/export', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员无权导出评审结果');
      }
      const data = await buildRoundResultData(repos, String(req.params.roundId));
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

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(`${data.projectCode}_${data.taskTitle}_第${data.roundNo}次评审结果.xlsx`)}`,
      );
      res.send(buffer);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/rounds/:roundId/withdraw', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const roundId = String(req.params.roundId);
      const reason = String(req.body?.reason ?? '').trim();

      const round = await repos.review.findRoundById(roundId);
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const task = (await repos.review.findTaskById(round.taskId))!;
      const [proj, orderedNodes] = await Promise.all([
        repos.process.findProjectById(task.projectId),
        repos.process.listProjectNodes(task.projectId),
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
        repos.review.findLatestOtherCompletedRound(task.id, roundId),
        repos.review.listActiveRoundExpertUserIds(roundId),
      ]);

      const restoredTaskStatus: ReviewTaskStatus = prevRoundId ? 'FAILED' : 'WAITING';
      const restoredCurrentRoundId = prevRoundId ?? null;

      let reactionResult: ReturnType<typeof computeNodeReactionPlan> | null = null;

      await repos.runInTx(async (tx) => {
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
          clientIp: req.ip,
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

      sendOk(req, res, {
        roundId,
        roundStatus: 'VOIDED',
        taskStatus: restoredTaskStatus,
        nodeStatus: reactionResult!.newNodeStatus,
        projectStatus: reactionResult!.newProjectStatus,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // ==================== 3.7 Artifacts, Jobs, Notifications ====================
  router.post('/artifacts/upload', requireAuth, uploadMem.single('file'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const projectId = String(req.body?.projectId ?? '').trim();
      if (!projectId) throw new DomainError('VALIDATION_ERROR', '缺少 projectId');
      if (!req.file) throw new DomainError('VALIDATION_ERROR', '请选择需要上传的文件');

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

      // Fix Multer latin1 filename encoding for UTF-8 Chinese filenames
      const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const stored = storeContentAddressedArtifact({
        originalName,
        buffer: req.file.buffer,
        allowedExts,
        maxSizeMb,
      });

      const artifactId = crypto.randomUUID();
      await repos.artifacts.createArtifact({
        id: artifactId,
        projectId,
        fileName: originalName,
        fileExt: stored.fileExt,
        mimeType: req.file.mimetype || 'application/octet-stream',
        fileSizeBytes: stored.fileSizeBytes,
        fileHash: stored.fileHash,
        storageUri: stored.storageUri,
        uploadedBy: actor.id,
      });

      sendOk(req, res, {
        artifactId,
        fileName: originalName,
        fileExt: stored.fileExt,
        fileSizeBytes: stored.fileSizeBytes,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/artifacts/:artifactId/download', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const artifactId = String(req.params.artifactId);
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

      res.setHeader('Content-Type', art.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(art.fileName)}`);
      fs.createReadStream(diskPath).pipe(res);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/jobs/:jobId', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const jobId = Number(req.params.jobId);
      const job = await repos.jobs.findJobById(jobId);
      if (!job) throw new DomainError('NOT_FOUND', '未找到后台作业');
      if (user.platformRole !== 'SYS_ADMIN' && job.createdBy && job.createdBy !== user.id) {
        throw new DomainError('FORBIDDEN_ROLE', '无权查看他人提交的后台作业');
      }
      sendOk(req, res, {
        jobId: job.id,
        jobType: job.jobType,
        status: job.status,
        result: job.resultJson ? JSON.parse(job.resultJson) : null,
        errorMessage: job.lastError ?? null,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/notifications', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const isReadParam = req.query.isRead;
      const isReadFilter = isReadParam === 'true' ? true : isReadParam === 'false' ? false : undefined;
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));

      const result = await repos.jobs.listNotifications(user.id, isReadFilter, page, pageSize);
      sendOk(req, res, {
        items: result.items,
        total: result.total,
        page,
        pageSize,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/notifications/:notificationId/read', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const id = String(req.params.notificationId);
      const recipientId = await repos.jobs.findNotificationRecipient(id);
      if (!recipientId) throw new DomainError('NOT_FOUND', '未找到通知');
      if (recipientId !== user.id) throw new DomainError('FORBIDDEN_ROLE', '无权操作他人通知');
      await repos.jobs.markNotificationRead(id);
      sendOk(req, res, { read: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/notifications/read-all', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      await repos.jobs.markAllNotificationsRead(user.id);
      sendOk(req, res, { readAll: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // Actionable todos summary for current user's dashboard
  router.get('/todos/summary', requireAuth, async (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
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

      sendOk(req, res, {
        myScoringRounds,
        waitingTasks,
        readyToCompleteRounds,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  return router;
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
