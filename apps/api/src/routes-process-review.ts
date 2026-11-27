import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { type DbClient, withTransaction } from '../../../packages/db/src/schema.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type {
  ExpertAssignStatus,
  ProjectNodeRecord,
  ProjectRecord,
  ReviewRoundRecord,
  ReviewSubmissionRecord,
  ReviewTaskRecord,
  ReviewTaskStatus,
  SkillPackageRecord,
  UserRecord,
  VisibilityScope,
} from '../../../packages/domain/src/common/types.ts';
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
import { enqueueOutboxEvent, recordAuditLog } from '../../../packages/infrastructure/src/audit.ts';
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

export function createProcessAndReviewRouter(db: DbClient): Router {
  const router = Router();
  const requireAuth = authSessionMiddleware(db);

  // ==================== 3.5 Stage Definitions ====================
  router.get('/stage-definitions', requireAuth, (req, res) => {
    try {
      const includeInactive = req.query.includeInactive === 'true';
      const stages = db
        .prepare(
          `SELECT * FROM stage_definition ${includeInactive ? '' : 'WHERE is_active = 1'} ORDER BY is_active DESC, sort_order ASC`,
        )
        .all() as Array<Record<string, any>>;

      const bindings = db
        .prepare(
          `SELECT b.stage_code, b.package_code, b.sort_order,
                  (SELECT name FROM skill_package sp WHERE sp.package_code = b.package_code AND sp.status = 'PUBLISHED' ORDER BY sp.published_at DESC LIMIT 1) AS display_name
           FROM stage_review_binding b
           ORDER BY b.sort_order ASC`,
        )
        .all() as Array<Record<string, any>>;

      const usedRows = db.prepare(`SELECT DISTINCT stage_code FROM project_node`).all() as Array<{ stage_code: string }>;
      const usedSet = new Set(usedRows.map((r) => r.stage_code));

      const maxRev = stages.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 1);
      sendOk(req, res, {
        revision: maxRev,
        stages: stages.map((s) => ({
          stageCode: s.stage_code,
          name: s.name,
          sortOrder: s.sort_order,
          isActive: Boolean(s.is_active),
          isUsed: usedSet.has(s.stage_code),
          reviews: bindings
            .filter((b) => b.stage_code === s.stage_code)
            .map((b) => ({
              packageCode: b.package_code,
              displayName: b.display_name ?? b.package_code,
            })),
        })),
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/stage-definitions', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const { revision, stages } = req.body ?? {};

      const currentRows = db.prepare(`SELECT stage_code, revision FROM stage_definition`).all() as Array<{
        stage_code: string;
        revision: number;
      }>;
      const currentRev = currentRows.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 1);
      if (typeof revision === 'number' && revision !== currentRev) {
        throw new DomainError('VERSION_CONFLICT', '项目流程已被其他管理员修改，请刷新后重试');
      }

      const usedRows = db.prepare(`SELECT DISTINCT stage_code FROM project_node`).all() as Array<{ stage_code: string }>;
      const usedSet = new Set(usedRows.map((r) => r.stage_code));

      const pubRows = db
        .prepare(`SELECT DISTINCT package_code FROM skill_package WHERE status = 'PUBLISHED' AND package_type = 'SCORING_RUBRIC'`)
        .all() as Array<{ package_code: string }>;
      const pubSet = new Set(pubRows.map((r) => r.package_code));

      const validated = validateStageDefinitions(stages, usedSet, pubSet);
      const nextRev = currentRev + 1;

      withTransaction(db, () => {
        // Clear bindings first, then upsert stages cleanly avoiding sort_order unique collisions
        db.prepare(`DELETE FROM stage_review_binding`).run();
        db.prepare(`UPDATE stage_definition SET sort_order = sort_order + 10000 WHERE is_active = 1`).run();

        const incomingCodes = new Set(validated.map((v) => v.stageCode));
        for (const row of currentRows) {
          if (!incomingCodes.has(row.stage_code) && !usedSet.has(row.stage_code)) {
            db.prepare(`DELETE FROM stage_definition WHERE stage_code = ?`).run(row.stage_code);
          }
        }

        for (const st of validated) {
          db.prepare(
            `INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT (stage_code) DO UPDATE SET
               name = excluded.name,
               sort_order = excluded.sort_order,
               is_active = excluded.is_active,
               revision = excluded.revision,
               updated_by = excluded.updated_by,
               updated_at = datetime('now')`,
          ).run(st.stageCode, st.name, st.sortOrder, st.isActive ? 1 : 0, nextRev, actor.id);

          st.reviewPackageCodes.forEach((pkgCode, idx) => {
            db.prepare(`INSERT INTO stage_review_binding (stage_code, package_code, sort_order) VALUES (?, ?, ?)`).run(
              st.stageCode,
              pkgCode,
              idx + 1,
            );
          });
        }

        recordAuditLog(db, {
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
  router.get('/projects', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const deptCode = String(req.query.deptCode ?? '').trim();
      const industryCode = String(req.query.industryCode ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const keyword = String(req.query.keyword ?? '').trim();
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));

      const rows = db
        .prepare(
          `SELECT p.*, pn.stage_name AS current_stage_name, pn.node_status AS current_node_status,
                  u.display_name AS owner_name
           FROM project p
           LEFT JOIN project_node pn ON pn.id = p.current_node_id
           LEFT JOIN sys_user u ON u.id = p.owner_id
           ORDER BY p.created_at DESC`,
        )
        .all() as Array<Record<string, any>>;

      const memberRows = db.prepare(`SELECT project_id FROM project_member WHERE user_id = ?`).all(user.id) as Array<{
        project_id: string;
      }>;
      const memberSet = new Set(memberRows.map((m) => m.project_id));

      const expertProjectRows = db
        .prepare(
          `SELECT DISTINCT rt.project_id
           FROM review_round_expert rre
           JOIN review_round rr ON rr.id = rre.round_id
           JOIN review_task rt ON rt.id = rr.task_id
           WHERE rre.user_id = ? AND rre.status = 'ASSIGNED'`,
        )
        .all(user.id) as Array<{ project_id: string }>;
      const expertProjSet = new Set(expertProjectRows.map((r) => r.project_id));

      const filtered = rows.filter((p) => {
        if (!canViewProject(user, p, memberSet.has(p.id), expertProjSet.has(p.id))) return false;
        if (deptCode && p.dept_code !== deptCode) return false;
        if (industryCode && p.industry_code !== industryCode) return false;
        if (status && p.status !== status) return false;
        if (keyword && !p.name.toLowerCase().includes(keyword.toLowerCase()) && !p.project_code.toLowerCase().includes(keyword.toLowerCase())) {
          return false;
        }
        return true;
      });

      const total = filtered.length;
      const items = filtered.slice((page - 1) * pageSize, page * pageSize).map((p) => ({
        id: p.id,
        projectCode: p.project_code,
        name: p.name,
        description: p.description,
        deptCode: p.dept_code,
        industryCode: p.industry_code,
        ownerId: p.owner_id,
        ownerName: p.owner_name,
        currentNodeId: p.current_node_id,
        currentStageName: p.current_stage_name,
        currentNodeStatus: p.current_node_status,
        status: p.status,
        visibilityScope: p.visibility_scope,
        createdAt: p.created_at,
      }));

      sendOk(req, res, { items, total, page, pageSize });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/projects', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const { projectCode, name, description, deptCode, industryCode, ownerId, visibilityScope, memberIds } = req.body ?? {};
      if (!projectCode || !name || !deptCode || !industryCode || !ownerId) {
        throw new DomainError('VALIDATION_ERROR', '项目编号、名称、部门、行业与负责人为必填');
      }

      const dup = db.prepare(`SELECT id FROM project WHERE project_code = ?`).get(String(projectCode).trim());
      if (dup) throw new DomainError('VALIDATION_ERROR', `项目编号 ${projectCode} 已存在`);

      const owner = db.prepare(`SELECT id FROM sys_user WHERE id = ? AND status = 'ACTIVE'`).get(String(ownerId));
      if (!owner) throw new DomainError('VALIDATION_ERROR', '指定的项目负责人不存在或已禁用');

      const activeStages = db
        .prepare(`SELECT stage_code, name, sort_order FROM stage_definition WHERE is_active = 1 ORDER BY sort_order ASC`)
        .all() as Array<{ stage_code: string; name: string; sort_order: number }>;
      if (activeStages.length === 0) {
        throw new DomainError('INVALID_STATE_TRANSITION', '当前没有启用的流程节点，无法创建项目');
      }

      const bindings = db
        .prepare(
          `SELECT b.stage_code, b.package_code, b.sort_order,
                  (SELECT name FROM skill_package sp WHERE sp.package_code = b.package_code AND sp.status = 'PUBLISHED' ORDER BY sp.published_at DESC LIMIT 1) AS display_name
           FROM stage_review_binding b
           ORDER BY b.sort_order ASC`,
        )
        .all() as Array<{ stage_code: string; package_code: string; sort_order: number; display_name: string | null }>;

      const scope: VisibilityScope =
        visibilityScope === 'DEPT_ONLY' || visibilityScope === 'RESTRICTED' ? visibilityScope : 'PUBLIC_INTERNAL';
      const projectId = crypto.randomUUID();
      let firstNodeId: string | null = null;

      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, status, visibility_scope)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'IN_PROGRESS', ?)`,
        ).run(
          projectId,
          String(projectCode).trim(),
          String(name).trim(),
          description ? String(description).trim() : null,
          String(deptCode).trim(),
          String(industryCode).trim(),
          String(ownerId),
          scope,
        );

        const uniqueMembers = new Set<string>(Array.isArray(memberIds) ? memberIds : []);
        uniqueMembers.delete(String(ownerId));
        db.prepare(`INSERT INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, 'OWNER')`).run(
          crypto.randomUUID(),
          projectId,
          String(ownerId),
        );
        for (const mid of uniqueMembers) {
          db.prepare(`INSERT OR IGNORE INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, 'MEMBER')`).run(
            crypto.randomUUID(),
            projectId,
            mid,
          );
        }

        activeStages.forEach((st, idx) => {
          const nodeId = crypto.randomUUID();
          if (idx === 0) firstNodeId = nodeId;
          db.prepare(
            `INSERT INTO project_node (id, project_id, stage_code, stage_name, stage_order, node_status)
             VALUES (?, ?, ?, ?, ?, ?)`,
          ).run(nodeId, projectId, st.stage_code, st.name, idx + 1, idx === 0 ? 'IN_PROGRESS' : 'NOT_STARTED');

          const stageBindings = bindings.filter((b) => b.stage_code === st.stage_code);
          for (const b of stageBindings) {
            db.prepare(
              `INSERT INTO review_task (id, project_id, node_id, package_code, display_name, sort_order, status)
               VALUES (?, ?, ?, ?, ?, ?, 'NOT_STARTED')`,
            ).run(crypto.randomUUID(), projectId, nodeId, b.package_code, b.display_name ?? b.package_code, b.sort_order);
          }
        });

        db.prepare(`UPDATE project SET current_node_id = ? WHERE id = ?`).run(firstNodeId, projectId);

        recordAuditLog(db, {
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

  router.get('/projects/:projectId', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const projectId = String(req.params.projectId);
      const proj = db.prepare(`SELECT * FROM project WHERE id = ?`).get(projectId) as Record<string, any> | undefined;
      if (!proj) throw new DomainError('NOT_FOUND', '未找到项目');

      const memberRow = db.prepare(`SELECT project_role FROM project_member WHERE project_id = ? AND user_id = ?`).get(projectId, user.id) as
        | { project_role: string }
        | undefined;
      const isExpertOnProj = Boolean(
        db
          .prepare(
            `SELECT 1 FROM review_round_expert rre
             JOIN review_round rr ON rr.id = rre.round_id
             JOIN review_task rt ON rt.id = rr.task_id
             WHERE rt.project_id = ? AND rre.user_id = ? AND rre.status = 'ASSIGNED' LIMIT 1`,
          )
          .get(projectId, user.id),
      );

      if (!canViewProject(user, proj, Boolean(memberRow), isExpertOnProj)) {
        throw new DomainError('NOT_FOUND', '项目不存在或无权访问');
      }

      const members = db
        .prepare(
          `SELECT pm.user_id, pm.project_role, u.username, u.display_name, u.dept_code, u.industry_code
           FROM project_member pm
           JOIN sys_user u ON u.id = pm.user_id
           WHERE pm.project_id = ? ORDER BY pm.project_role DESC, u.display_name ASC`,
        )
        .all(projectId) as Array<Record<string, any>>;

      const nodes = db
        .prepare(`SELECT * FROM project_node WHERE project_id = ? ORDER BY stage_order ASC`)
        .all(projectId) as Array<Record<string, any>>;

      const tasks = db
        .prepare(
          `SELECT rt.*, sp.schema_json AS locked_schema_json, sp.version AS locked_version,
                  rr.final_score AS latest_final_score, rr.is_passed AS latest_is_passed, rr.round_no AS latest_round_no,
                  (SELECT COUNT(*) FROM review_round r2 WHERE r2.task_id = rt.id AND r2.status = 'COMPLETED') AS used_rounds,
                  (SELECT r3.id FROM review_round r3 WHERE r3.task_id = rt.id AND r3.status = 'SCORING' LIMIT 1) AS active_round_id
           FROM review_task rt
           LEFT JOIN skill_package sp ON sp.id = rt.rubric_package_id
           LEFT JOIN review_round rr ON rr.id = rt.current_round_id
           WHERE rt.project_id = ?
           ORDER BY rt.sort_order ASC`,
        )
        .all(projectId) as Array<Record<string, any>>;

      const artifacts = db
        .prepare(
          `SELECT a.*, u.display_name AS uploader_name,
                  EXISTS (SELECT 1 FROM review_round_artifact ra WHERE ra.artifact_id = a.id) AS is_used_in_round
           FROM artifact a
           JOIN sys_user u ON u.id = a.uploaded_by
           WHERE a.project_id = ?
           ORDER BY a.created_at DESC`,
        )
        .all(projectId) as Array<Record<string, any>>;

      const hideScores = user.platformRole === 'SYS_ADMIN';

      sendOk(req, res, {
        project: {
          id: proj.id,
          projectCode: proj.project_code,
          name: proj.name,
          description: proj.description,
          deptCode: proj.dept_code,
          industryCode: proj.industry_code,
          ownerId: proj.owner_id,
          currentNodeId: proj.current_node_id,
          status: proj.status,
          visibilityScope: proj.visibility_scope,
          createdAt: proj.created_at,
          myProjectRole: memberRow?.project_role ?? null,
        },
        members: members.map((m) => ({
          userId: m.user_id,
          role: m.project_role,
          username: m.username,
          displayName: m.display_name,
          deptCode: m.dept_code,
          industryCode: m.industry_code,
        })),
        nodes: nodes.map((n) => ({
          nodeId: n.id,
          stageCode: n.stage_code,
          stageName: n.stage_name,
          sortOrder: n.stage_order,
          status: n.node_status,
          submittedAt: n.submitted_at,
          completedAt: n.completed_at,
          reviews: tasks
            .filter((t) => t.node_id === n.id)
            .map((t) => {
              const maxRounds = t.locked_schema_json
                ? JSON.parse(t.locked_schema_json).scoringRule?.maxRounds ?? 3
                : 3;
              return {
                taskId: t.id,
                packageCode: t.package_code,
                displayName: t.display_name,
                status: t.status,
                usedRounds: t.used_rounds,
                maxRounds,
                lockedVersion: t.locked_version,
                activeRoundId: t.active_round_id,
                currentRoundId: t.current_round_id,
                latestFinalScore: hideScores ? null : t.latest_final_score,
                latestIsPassed: hideScores ? null : t.latest_is_passed === null ? null : Boolean(t.latest_is_passed),
              };
            }),
        })),
        artifacts: artifacts.map((a) => ({
          artifactId: a.id,
          fileName: a.file_name,
          fileExt: a.file_ext,
          fileSizeBytes: a.file_size_bytes,
          uploadedBy: a.uploaded_by,
          uploaderName: a.uploader_name,
          isUsedInRound: Boolean(a.is_used_in_round),
          createdAt: a.created_at,
        })),
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/projects/:projectId/members', requireAuth, (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const projectId = String(req.params.projectId);
      const proj = db.prepare(`SELECT * FROM project WHERE id = ?`).get(projectId) as Record<string, any> | undefined;
      if (!proj) throw new DomainError('NOT_FOUND', '未找到项目');

      const isOwner = proj.owner_id === actor.id;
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

      withTransaction(db, () => {
        db.prepare(`DELETE FROM project_member WHERE project_id = ?`).run(projectId);
        for (const m of members) {
          db.prepare(`INSERT OR IGNORE INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, ?)`).run(
            crypto.randomUUID(),
            projectId,
            m.userId,
            m.role === 'OWNER' ? 'OWNER' : 'MEMBER',
          );
        }
        db.prepare(`UPDATE project SET owner_id = ?, updated_at = datetime('now') WHERE id = ?`).run(owners[0].userId, projectId);
        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'PROJECT_MEMBERS_CHANGED',
          targetType: 'PROJECT',
          targetId: projectId,
          diffSnapshot: { memberCount: members.length },
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { updated: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/nodes/:nodeId/submit', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const nodeId = String(req.params.nodeId);

      const nodeRow = db.prepare(`SELECT * FROM project_node WHERE id = ?`).get(nodeId) as Record<string, any> | undefined;
      if (!nodeRow) throw new DomainError('NOT_FOUND', '未找到项目节点');

      const projRow = db.prepare(`SELECT * FROM project WHERE id = ?`).get(nodeRow.project_id) as Record<string, any>;
      const taskCount = (db.prepare(`SELECT COUNT(*) AS c FROM review_task WHERE node_id = ?`).get(nodeId) as { c: number }).c;
      const artCount = (db.prepare(`SELECT COUNT(*) AS c FROM artifact WHERE project_id = ?`).get(projRow.id) as { c: number }).c;

      assertCanSubmitNode(mapProjectRow(projRow), mapNodeRow(nodeRow), taskCount, artCount);

      withTransaction(db, () => {
        db.prepare(
          `UPDATE project_node SET node_status = 'IN_REVIEW', submitted_by = ?, submitted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
        ).run(actor.id, nodeId);
        db.prepare(
          `UPDATE review_task SET status = 'WAITING', updated_at = datetime('now') WHERE node_id = ? AND status = 'NOT_STARTED'`,
        ).run(nodeId);

        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'NODE_SUBMITTED',
          targetType: 'PROJECT_NODE',
          targetId: nodeId,
          reason: req.body?.comment ?? '提交评审',
          diffSnapshot: { projectId: projRow.id, stageCode: nodeRow.stage_code },
          clientIp: req.ip,
        });

        enqueueOutboxEvent(db, {
          eventType: 'NODE_SUBMITTED',
          aggregateType: 'PROJECT_NODE',
          aggregateId: nodeId,
          payload: {
            projectId: projRow.id,
            projectName: projRow.name,
            nodeId,
            stageName: nodeRow.stage_name,
          },
        });
      });

      sendOk(req, res, { nodeId, nodeStatus: 'IN_REVIEW' });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/nodes/:nodeId/confirm', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const nodeId = String(req.params.nodeId);

      const nodeRow = db.prepare(`SELECT * FROM project_node WHERE id = ?`).get(nodeId) as Record<string, any> | undefined;
      if (!nodeRow) throw new DomainError('NOT_FOUND', '未找到项目节点');

      const projRow = db.prepare(`SELECT * FROM project WHERE id = ?`).get(nodeRow.project_id) as Record<string, any>;
      const taskCount = (db.prepare(`SELECT COUNT(*) AS c FROM review_task WHERE node_id = ?`).get(nodeId) as { c: number }).c;

      assertCanConfirmNode(mapProjectRow(projRow), mapNodeRow(nodeRow), taskCount);

      const orderedNodes = (
        db.prepare(`SELECT * FROM project_node WHERE project_id = ? ORDER BY stage_order ASC`).all(projRow.id) as Array<Record<string, any>>
      ).map(mapNodeRow);
      const idx = orderedNodes.findIndex((n) => n.id === nodeId);
      const nextNode = idx + 1 < orderedNodes.length ? orderedNodes[idx + 1] : undefined;

      withTransaction(db, () => {
        db.prepare(
          `UPDATE project_node SET node_status = 'COMPLETED', submitted_by = ?, submitted_at = datetime('now'), completed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`,
        ).run(actor.id, nodeId);

        if (nextNode) {
          db.prepare(`UPDATE project_node SET node_status = 'IN_PROGRESS', updated_at = datetime('now') WHERE id = ?`).run(nextNode.id);
          db.prepare(`UPDATE project SET current_node_id = ?, updated_at = datetime('now') WHERE id = ?`).run(nextNode.id, projRow.id);
        } else {
          db.prepare(`UPDATE project SET status = 'COMPLETED', updated_at = datetime('now') WHERE id = ?`).run(projRow.id);
        }

        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'NODE_COMPLETED',
          targetType: 'PROJECT_NODE',
          targetId: nodeId,
          reason: req.body?.comment ?? '无挂接评审节点确认完成',
          diffSnapshot: { projectId: projRow.id, nextNodeId: nextNode?.id ?? null, projectCompleted: !nextNode },
          clientIp: req.ip,
        });

        enqueueOutboxEvent(db, {
          eventType: 'NODE_COMPLETED',
          aggregateType: 'PROJECT_NODE',
          aggregateId: nodeId,
          payload: {
            projectId: projRow.id,
            projectName: projRow.name,
            stageName: nodeRow.stage_name,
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
  router.get('/tasks/:taskId', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能查看评审任务与分数明细');
      }
      const taskId = String(req.params.taskId);
      const task = db
        .prepare(
          `SELECT rt.*, p.name AS project_name, p.project_code, p.industry_code AS project_industry_code,
                  pn.stage_name, pn.node_status
           FROM review_task rt
           JOIN project p ON p.id = rt.project_id
           JOIN project_node pn ON pn.id = rt.node_id
           WHERE rt.id = ?`,
        )
        .get(taskId) as Record<string, any> | undefined;
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const rounds = db
        .prepare(`SELECT * FROM review_round WHERE task_id = ? ORDER BY round_no ASC, created_at ASC`)
        .all(taskId) as Array<Record<string, any>>;

      const lockedRubric = task.rubric_package_id
        ? (db.prepare(`SELECT id, package_code, name, version, schema_json FROM skill_package WHERE id = ?`).get(task.rubric_package_id) as Record<string, any>)
        : null;

      const availableVersions = db
        .prepare(
          `SELECT id, package_code, name, version, published_at, schema_json
           FROM skill_package WHERE package_code = ? AND status = 'PUBLISHED'
           ORDER BY published_at DESC`,
        )
        .all(task.package_code) as Array<Record<string, any>>;

      const usedRounds = rounds.filter((r) => r.status === 'COMPLETED').length;
      const activeSchema = lockedRubric
        ? JSON.parse(lockedRubric.schema_json)
        : availableVersions[0]
          ? JSON.parse(availableVersions[0].schema_json)
          : null;
      const maxRounds = activeSchema?.scoringRule?.maxRounds ?? 3;

      sendOk(req, res, {
        task: {
          taskId: task.id,
          projectId: task.project_id,
          projectCode: task.project_code,
          projectName: task.project_name,
          projectIndustryCode: task.project_industry_code,
          nodeId: task.node_id,
          stageName: task.stage_name,
          nodeStatus: task.node_status,
          packageCode: task.package_code,
          displayName: task.display_name,
          status: task.status,
          usedRounds,
          maxRounds,
          rubricPackageId: task.rubric_package_id,
          lockedVersion: lockedRubric?.version ?? null,
          scoringRule: activeSchema?.scoringRule ?? null,
          currentRoundId: task.current_round_id,
        },
        availableRubricVersions: availableVersions.map((v) => ({
          id: v.id,
          name: v.name,
          version: v.version,
          publishedAt: v.published_at,
          scoringRule: JSON.parse(v.schema_json).scoringRule,
        })),
        rounds: rounds.map((r) => ({
          roundId: r.id,
          roundNo: r.round_no,
          status: r.status,
          scoreCap: r.score_cap,
          passScore: r.pass_score,
          avgScore: r.status === 'SCORING' ? null : r.avg_score,
          finalScore: r.status === 'SCORING' ? null : r.final_score,
          isCapped: r.status === 'SCORING' ? null : Boolean(r.is_capped),
          isPassed: r.status === 'SCORING' ? null : r.is_passed === null ? null : Boolean(r.is_passed),
          voidReason: r.void_reason,
          createdAt: r.created_at,
          completedAt: r.completed_at,
          voidedAt: r.voided_at,
        })),
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/tasks/:taskId/resubmit', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const taskId = String(req.params.taskId);
      const taskRow = db.prepare(`SELECT * FROM review_task WHERE id = ?`).get(taskId) as Record<string, any> | undefined;
      if (!taskRow) throw new DomainError('NOT_FOUND', '未找到评审任务');

      assertCanResubmitReview(mapTaskRow(taskRow));

      withTransaction(db, () => {
        db.prepare(`UPDATE review_task SET status = 'WAITING', updated_at = datetime('now') WHERE id = ?`).run(taskId);
        recordAuditLog(db, {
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
  router.get('/experts', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const industryCode = String(req.query.industryCode ?? '').trim();
      const keyword = String(req.query.keyword ?? '').trim();
      const includeNonExperts = req.query.includeNonExperts === 'true';

      const rows = db
        .prepare(
          `SELECT u.*,
                  (SELECT COUNT(*) FROM review_round_expert rre
                   JOIN review_round rr ON rr.id = rre.round_id
                   WHERE rre.user_id = u.id AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING') AS pending_count
           FROM sys_user u
           WHERE u.status = 'ACTIVE' ${includeNonExperts ? '' : 'AND u.is_expert = 1'}
           ORDER BY u.is_expert DESC, u.display_name ASC`,
        )
        .all() as Array<Record<string, any>>;

      const filtered = rows.filter((u) => {
        if (industryCode && u.industry_code !== industryCode) return false;
        if (keyword && !u.display_name.toLowerCase().includes(keyword.toLowerCase()) && !u.username.toLowerCase().includes(keyword.toLowerCase())) {
          return false;
        }
        return true;
      });

      sendOk(req, res, {
        items: filtered.map((u) => ({
          userId: u.id,
          username: u.username,
          displayName: u.display_name,
          deptCode: u.dept_code,
          industryCode: u.industry_code,
          isExpert: Boolean(u.is_expert),
          pendingCount: u.pending_count,
        })),
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/experts/:userId', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const userId = String(req.params.userId);
      const { isExpert } = req.body ?? {};
      const row = db.prepare(`SELECT id, display_name, is_expert FROM sys_user WHERE id = ?`).get(userId) as Record<string, any> | undefined;
      if (!row) throw new DomainError('NOT_FOUND', '未找到人员');

      withTransaction(db, () => {
        db.prepare(`UPDATE sys_user SET is_expert = ?, updated_at = datetime('now') WHERE id = ?`).run(isExpert ? 1 : 0, userId);
        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'EXPERT_POOL_CHANGED',
          targetType: 'SYS_USER',
          targetId: userId,
          diffSnapshot: { displayName: row.display_name, before: Boolean(row.is_expert), after: Boolean(isExpert) },
          clientIp: req.ip,
        });
      });

      sendOk(req, res, { userId, isExpert: Boolean(isExpert) });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/tasks/:taskId/expert-candidates', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const taskId = String(req.params.taskId);
      const task = db
        .prepare(`SELECT rt.id, p.industry_code FROM review_task rt JOIN project p ON p.id = rt.project_id WHERE rt.id = ?`)
        .get(taskId) as { id: string; industry_code: string } | undefined;
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const candidates = getExpertCandidates(db, task.industry_code);
      sendOk(req, res, { projectIndustryCode: task.industry_code, candidates });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/tasks/:taskId/expert-suggestions', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const taskId = String(req.params.taskId);
      const { count, excludeUserIds } = req.body ?? {};
      const task = db
        .prepare(`SELECT rt.id, p.industry_code FROM review_task rt JOIN project p ON p.id = rt.project_id WHERE rt.id = ?`)
        .get(taskId) as { id: string; industry_code: string } | undefined;
      if (!task) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const candidates = getExpertCandidates(db, task.industry_code);
      const experts = rankSuggestedExperts(candidates, Number(count ?? 3), new Set(Array.isArray(excludeUserIds) ? excludeUserIds : []));
      sendOk(req, res, { experts });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/tasks/:taskId/rounds', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const taskId = String(req.params.taskId);
      const { rubricPackageId, expertUserIds, assignMode, artifactIds } = req.body ?? {};

      const taskRow = db.prepare(`SELECT * FROM review_task WHERE id = ?`).get(taskId) as Record<string, any> | undefined;
      if (!taskRow) throw new DomainError('NOT_FOUND', '未找到评审任务');

      const projRow = db.prepare(`SELECT * FROM project WHERE id = ?`).get(taskRow.project_id) as Record<string, any>;
      const targetRubricId = taskRow.rubric_package_id || rubricPackageId;

      let rubricRow: Record<string, any> | undefined;
      if (targetRubricId) {
        rubricRow = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(targetRubricId) as Record<string, any> | undefined;
      } else {
        rubricRow = db
          .prepare(`SELECT * FROM skill_package WHERE package_code = ? AND status = 'PUBLISHED' ORDER BY published_at DESC LIMIT 1`)
          .get(taskRow.package_code) as Record<string, any> | undefined;
      }
      if (!rubricRow) {
        throw new DomainError('NOT_FOUND', `评审模板「${taskRow.package_code}」尚无已发布版本`);
      }

      const existingRounds = (
        db.prepare(`SELECT * FROM review_round WHERE task_id = ?`).all(taskId) as Array<Record<string, any>>
      ).map(mapRoundRow);

      const expertIds: string[] = Array.isArray(expertUserIds) ? expertUserIds : [];
      const expertRows: UserRecord[] = expertIds.map((uid) => {
        const u = db.prepare(`SELECT * FROM sys_user WHERE id = ?`).get(uid) as Record<string, any> | undefined;
        if (!u) throw new DomainError('NOT_FOUND', `未找到专家账号 ${uid}`);
        return mapUserRow(u);
      });

      const projArtRows = db.prepare(`SELECT id FROM artifact WHERE project_id = ?`).all(projRow.id) as Array<{ id: string }>;
      const projArtSet = new Set(projArtRows.map((a) => a.id));

      const prep = prepareStartRound({
        task: mapTaskRow(taskRow),
        project: mapProjectRow(projRow),
        rubric: mapSkillRow(rubricRow),
        existingRounds,
        experts: expertRows,
        requestedArtifactIds: Array.isArray(artifactIds) ? artifactIds : [],
        projectArtifactIds: projArtSet,
        requestedRubricPackageId: rubricPackageId,
      });

      const roundId = crypto.randomUUID();
      const mode = assignMode === 'SUGGESTED' ? 'SUGGESTED' : 'MANUAL';

      withTransaction(db, () => {
        if (!taskRow.rubric_package_id) {
          db.prepare(`UPDATE review_task SET rubric_package_id = ? WHERE id = ?`).run(prep.lockedRubricId, taskId);
        }

        db.prepare(
          `INSERT INTO review_round (id, task_id, round_no, rubric_package_id, score_cap, pass_score, status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, 'SCORING', ?)`,
        ).run(roundId, taskId, prep.roundNo, prep.lockedRubricId, prep.scoreCap, prep.passScore, actor.id);

        for (const eid of expertIds) {
          db.prepare(
            `INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, assigned_by)
             VALUES (?, ?, ?, ?, 'ASSIGNED', ?)`,
          ).run(crypto.randomUUID(), roundId, eid, mode, actor.id);
        }

        for (const aid of artifactIds as string[]) {
          db.prepare(`INSERT INTO review_round_artifact (round_id, artifact_id) VALUES (?, ?)`).run(roundId, aid);
        }

        db.prepare(`UPDATE review_task SET status = 'IN_REVIEW', updated_at = datetime('now') WHERE id = ?`).run(taskId);

        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'ROUND_STARTED',
          targetType: 'REVIEW_ROUND',
          targetId: roundId,
          diffSnapshot: { taskId, roundNo: prep.roundNo, scoreCap: prep.scoreCap, expertCount: expertIds.length },
          clientIp: req.ip,
        });

        enqueueOutboxEvent(db, {
          eventType: 'ROUND_STARTED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: projRow.id,
            projectName: projRow.name,
            taskId,
            taskTitle: taskRow.display_name,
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

  router.get('/rounds/:roundId', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能访问评审详情');
      }
      const roundId = String(req.params.roundId);
      const round = db
        .prepare(
          `SELECT rr.*, rt.project_id, rt.node_id, rt.display_name AS task_title,
                  p.project_code, p.name AS project_name, p.industry_code AS project_industry_code,
                  pn.stage_name, sp.name AS rubric_name, sp.version AS rubric_version
           FROM review_round rr
           JOIN review_task rt ON rt.id = rr.task_id
           JOIN project p ON p.id = rt.project_id
           JOIN project_node pn ON pn.id = rt.node_id
           JOIN skill_package sp ON sp.id = rr.rubric_package_id
           WHERE rr.id = ?`,
        )
        .get(roundId) as Record<string, any> | undefined;
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审记录');

      const artifacts = db
        .prepare(
          `SELECT a.id AS artifactId, a.file_name AS fileName, a.file_ext AS fileExt, a.file_size_bytes AS fileSizeBytes, a.created_at AS createdAt
           FROM review_round_artifact ra
           JOIN artifact a ON a.id = ra.artifact_id
           WHERE ra.round_id = ? ORDER BY a.created_at ASC`,
        )
        .all(roundId);

      sendOk(req, res, {
        roundId: round.id,
        taskId: round.task_id,
        projectId: round.project_id,
        projectCode: round.project_code,
        projectName: round.project_name,
        projectIndustryCode: round.project_industry_code,
        stageName: round.stage_name,
        taskTitle: round.task_title,
        roundNo: round.round_no,
        status: round.status,
        scoreCap: round.score_cap,
        passScore: round.pass_score,
        rubricName: round.rubric_name,
        rubricVersion: round.rubric_version,
        artifacts,
        // Strictly hide scores & comments while SCORING
        finalScore: round.status === 'SCORING' ? null : round.final_score,
        isPassed: round.status === 'SCORING' ? null : round.is_passed === null ? null : Boolean(round.is_passed),
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/rounds/:roundId/submissions/me', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const roundId = String(req.params.roundId);
      const round = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const assign = db
        .prepare(`SELECT * FROM review_round_expert WHERE round_id = ? AND user_id = ? AND status = 'ASSIGNED'`)
        .get(roundId, user.id) as Record<string, any> | undefined;
      if (!assign) {
        throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的分配专家');
      }

      const rubricRow = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(round.rubric_package_id) as Record<string, any>;
      const schemaJson: ScoringRubricSchemaDTO = JSON.parse(rubricRow.schema_json);

      let subRow = db
        .prepare(
          `SELECT * FROM review_submission
           WHERE round_id = ? AND reviewer_type = 'HUMAN' AND reviewer_id = ? AND status <> 'DISCARDED'`,
        )
        .get(roundId, user.id) as Record<string, any> | undefined;

      if (!subRow) {
        const initialScores: SubmissionScoresDTO = {
          dimensions: schemaJson.dimensions.map((d) => ({
            dimensionId: d.dimensionId,
            items: d.items.map((it) => ({ itemId: it.itemId, score: it.maxScore, comment: '' })),
          })),
        };
        const subId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, status, scores_json, overall_comment)
           VALUES (?, ?, 'HUMAN', ?, 'DRAFT', ?, '')`,
        ).run(subId, roundId, user.id, JSON.stringify(initialScores));
        subRow = db.prepare(`SELECT * FROM review_submission WHERE id = ?`).get(subId) as Record<string, any>;
      }

      sendOk(req, res, {
        submission: mapSubmissionRow(subRow),
        rubric: {
          id: rubricRow.id,
          name: rubricRow.name,
          version: rubricRow.version,
          schemaJson,
          sopMarkdown: rubricRow.sop_markdown,
        },
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/rounds/:roundId/submissions/me/draft', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const roundId = String(req.params.roundId);
      const { scores, overallComment } = req.body ?? {};

      const round = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');
      if (round.status !== 'SCORING') throw new DomainError('INVALID_STATE_TRANSITION', '本次评审已结束打分');

      const assign = db
        .prepare(`SELECT * FROM review_round_expert WHERE round_id = ? AND user_id = ? AND status = 'ASSIGNED'`)
        .get(roundId, user.id);
      if (!assign) throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效专家');

      const sub = db
        .prepare(
          `SELECT * FROM review_submission
           WHERE round_id = ? AND reviewer_type = 'HUMAN' AND reviewer_id = ? AND status <> 'DISCARDED'`,
        )
        .get(roundId, user.id) as Record<string, any> | undefined;
      if (!sub || sub.status !== 'DRAFT') {
        throw new DomainError('INVALID_STATE_TRANSITION', '评分已提交，不能直接保存草稿');
      }

      const rubricRow = db.prepare(`SELECT schema_json FROM skill_package WHERE id = ?`).get(round.rubric_package_id) as {
        schema_json: string;
      };
      const schemaJson: ScoringRubricSchemaDTO = JSON.parse(rubricRow.schema_json);
      const validator = buildSubmissionValidator(schemaJson);
      const check = validator.validateDraft(scores);
      if (!check.valid) {
        throw new DomainError('VALIDATION_ERROR', check.issues[0]?.message ?? '评分格式不合法', 400, check.issues);
      }

      const draftTotal = calculateSubmissionTotal(schemaJson, scores);
      db.prepare(
        `UPDATE review_submission
         SET scores_json = ?, total_score = ?, overall_comment = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(JSON.stringify(scores), draftTotal, String(overallComment ?? ''), sub.id);

      const updated = db.prepare(`SELECT * FROM review_submission WHERE id = ?`).get(sub.id) as Record<string, any>;
      sendOk(req, res, mapSubmissionRow(updated));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/rounds/:roundId/submissions/me/submit', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const roundId = String(req.params.roundId);
      const { scores, overallComment } = req.body ?? {};

      const roundRow = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      if (!roundRow) throw new DomainError('NOT_FOUND', '未找到评审');

      const taskRow = db
        .prepare(`SELECT rt.*, p.name AS project_name FROM review_task rt JOIN project p ON p.id = rt.project_id WHERE rt.id = ?`)
        .get(roundRow.task_id) as Record<string, any>;

      const assignRow = db
        .prepare(`SELECT * FROM review_round_expert WHERE round_id = ? AND user_id = ? AND status = 'ASSIGNED'`)
        .get(roundId, user.id) as Record<string, any> | undefined;

      const subRow = db
        .prepare(
          `SELECT * FROM review_submission
           WHERE round_id = ? AND reviewer_type = 'HUMAN' AND reviewer_id = ? AND status <> 'DISCARDED'`,
        )
        .get(roundId, user.id) as Record<string, any> | undefined;

      const rubricRow = db.prepare(`SELECT schema_json FROM skill_package WHERE id = ?`).get(roundRow.rubric_package_id) as {
        schema_json: string;
      };
      const schemaJson: ScoringRubricSchemaDTO = JSON.parse(rubricRow.schema_json);

      const { totalScore } = validateAndScoreSubmission({
        round: mapRoundRow(roundRow),
        assignment: assignRow ? mapAssignmentRow(assignRow) : undefined,
        submission: subRow ? mapSubmissionRow(subRow) : undefined,
        rubricSchema: schemaJson,
        scores,
        overallComment: String(overallComment ?? ''),
      });

      const subId = subRow ? subRow.id : crypto.randomUUID();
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

      withTransaction(db, () => {
        if (subRow) {
          db.prepare(
            `UPDATE review_submission
             SET status = 'SUBMITTED', scores_json = ?, total_score = ?, overall_comment = ?, submitted_at = datetime('now'), updated_at = datetime('now')
             WHERE id = ?`,
          ).run(JSON.stringify(scores), totalScore, String(overallComment ?? ''), subId);
        } else {
          db.prepare(
            `INSERT INTO review_submission (id, round_id, reviewer_type, reviewer_id, status, scores_json, total_score, overall_comment, submitted_at)
             VALUES (?, ?, 'HUMAN', ?, 'SUBMITTED', ?, ?, ?, datetime('now'))`,
          ).run(subId, roundId, user.id, JSON.stringify(scores), totalScore, String(overallComment ?? ''));
        }

        // Dual-write normalized review_score_item rows atomically
        db.prepare(`DELETE FROM review_score_item WHERE submission_id = ?`).run(subId);
        const insItem = db.prepare(
          `INSERT INTO review_score_item (submission_id, round_id, project_id, rubric_package_id, reviewer_type, dimension_id, item_id, category_tag, score, max_score, item_comment)
           VALUES (?, ?, ?, ?, 'HUMAN', ?, ?, ?, ?, ?, ?)`,
        );
        for (const [itemId, meta] of itemMeta.entries()) {
          const val = itemCommentMap.get(itemId)!;
          insItem.run(
            subId,
            roundId,
            taskRow.project_id,
            roundRow.rubric_package_id,
            meta.dimId,
            itemId,
            meta.tag ?? null,
            val.score,
            meta.maxScore,
            val.comment ?? '',
          );
        }

        const totalAssigned = (
          db.prepare(`SELECT COUNT(*) AS c FROM review_round_expert WHERE round_id = ? AND status = 'ASSIGNED'`).get(roundId) as { c: number }
        ).c;
        const totalSubmitted = (
          db
            .prepare(`SELECT COUNT(*) AS c FROM review_submission WHERE round_id = ? AND reviewer_type = 'HUMAN' AND status = 'SUBMITTED'`)
            .get(roundId) as { c: number }
        ).c;

        enqueueOutboxEvent(db, {
          eventType: 'SUBMISSION_SUBMITTED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: taskRow.project_id,
            projectName: taskRow.project_name,
            taskTitle: taskRow.display_name,
            roundId,
            roundNo: roundRow.round_no,
            allSubmitted: totalSubmitted >= totalAssigned,
          },
        });
      });

      const saved = db.prepare(`SELECT * FROM review_submission WHERE id = ?`).get(subId) as Record<string, any>;
      sendOk(req, res, mapSubmissionRow(saved));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/rounds/:roundId/progress', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const roundId = String(req.params.roundId);
      const round = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      if (!round) throw new DomainError('NOT_FOUND', '未找到评审');

      const assignments = db
        .prepare(
          `SELECT rre.*, u.display_name, u.username, u.dept_code, u.industry_code,
                  rs.id AS submission_id, rs.status AS submission_status, rs.return_count, rs.last_return_reason, rs.submitted_at
           FROM review_round_expert rre
           JOIN sys_user u ON u.id = rre.user_id
           LEFT JOIN review_submission rs
             ON rs.round_id = rre.round_id AND rs.reviewer_type = 'HUMAN' AND rs.reviewer_id = rre.user_id AND rs.status <> 'DISCARDED'
           WHERE rre.round_id = ?
           ORDER BY rre.status ASC, rre.assigned_at ASC`,
        )
        .all(roundId) as Array<Record<string, any>>;

      const active = assignments.filter((a) => a.status === 'ASSIGNED');
      const allSubmitted = active.length > 0 && active.every((a) => a.submission_status === 'SUBMITTED');

      // Strictly return progress statuses ONLY — NEVER return scores here!
      sendOk(req, res, {
        roundId,
        roundStatus: round.status,
        allSubmitted,
        experts: assignments.map((a) => ({
          assignmentId: a.id,
          userId: a.user_id,
          username: a.username,
          displayName: a.display_name,
          deptCode: a.dept_code,
          industryCode: a.industry_code,
          assignMode: a.assign_mode,
          assignStatus: a.status,
          replaceReason: a.replace_reason,
          submissionId: a.submission_id,
          progressStatus: !a.submission_status ? 'NOT_STARTED' : a.submission_status,
          returnCount: a.return_count ?? 0,
          lastReturnReason: a.last_return_reason,
          submittedAt: a.submitted_at,
        })),
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/rounds/:roundId/submissions/:submissionId/return', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const roundId = String(req.params.roundId);
      const submissionId = String(req.params.submissionId);
      const reason = String(req.body?.reason ?? '').trim();

      const roundRow = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      if (!roundRow) throw new DomainError('NOT_FOUND', '未找到评审');

      const subRow = db.prepare(`SELECT * FROM review_submission WHERE id = ? AND round_id = ?`).get(submissionId, roundId) as
        | Record<string, any>
        | undefined;
      assertCanReturnSubmission(mapRoundRow(roundRow), subRow ? mapSubmissionRow(subRow) : undefined, reason);

      const taskRow = db
        .prepare(`SELECT rt.project_id, rt.display_name, p.name AS project_name FROM review_task rt JOIN project p ON p.id = rt.project_id WHERE rt.id = ?`)
        .get(roundRow.task_id) as { project_id: string; display_name: string; project_name: string };

      withTransaction(db, () => {
        db.prepare(
          `UPDATE review_submission
           SET status = 'DRAFT', submitted_at = NULL, return_count = return_count + 1, last_return_reason = ?, updated_at = datetime('now')
           WHERE id = ?`,
        ).run(reason, submissionId);
        db.prepare(`DELETE FROM review_score_item WHERE submission_id = ?`).run(submissionId);

        // Strictly DO NOT log score values in audit diff_snapshot before round completion!
        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'SUBMISSION_RETURNED',
          targetType: 'REVIEW_SUBMISSION',
          targetId: submissionId,
          reason,
          diffSnapshot: {
            roundId,
            expertUserId: subRow!.reviewer_id,
            previousStatus: 'SUBMITTED',
            newStatus: 'DRAFT',
            returnCount: (subRow!.return_count ?? 0) + 1,
          },
          clientIp: req.ip,
        });

        enqueueOutboxEvent(db, {
          eventType: 'SUBMISSION_RETURNED',
          aggregateType: 'REVIEW_SUBMISSION',
          aggregateId: submissionId,
          payload: {
            projectId: taskRow.project_id,
            projectName: taskRow.project_name,
            taskTitle: taskRow.display_name,
            roundId,
            expertId: subRow!.reviewer_id,
            reason,
          },
        });
      });

      sendOk(req, res, { submissionId, status: 'DRAFT' });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/rounds/:roundId/experts/:userId/replace', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const roundId = String(req.params.roundId);
      const oldUserId = String(req.params.userId);
      const newUserId = String(req.body?.newUserId ?? '');
      const reason = String(req.body?.reason ?? '').trim();

      const roundRow = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      if (!roundRow) throw new DomainError('NOT_FOUND', '未找到评审');

      const taskRow = db
        .prepare(
          `SELECT rt.project_id, rt.display_name, p.name AS project_name, p.industry_code
           FROM review_task rt JOIN project p ON p.id = rt.project_id WHERE rt.id = ?`,
        )
        .get(roundRow.task_id) as { project_id: string; display_name: string; project_name: string; industry_code: string };

      const oldAssign = db
        .prepare(`SELECT * FROM review_round_expert WHERE round_id = ? AND user_id = ? AND status = 'ASSIGNED'`)
        .get(roundId, oldUserId) as Record<string, any> | undefined;

      const oldSub = db
        .prepare(
          `SELECT * FROM review_submission WHERE round_id = ? AND reviewer_type = 'HUMAN' AND reviewer_id = ? AND status <> 'DISCARDED'`,
        )
        .get(roundId, oldUserId) as Record<string, any> | undefined;

      const newExpertRow = db.prepare(`SELECT * FROM sys_user WHERE id = ?`).get(newUserId) as Record<string, any> | undefined;
      const allRoundUsers = db.prepare(`SELECT user_id FROM review_round_expert WHERE round_id = ?`).all(roundId) as Array<{
        user_id: string;
      }>;

      assertCanReplaceExpert({
        round: mapRoundRow(roundRow),
        oldAssignment: oldAssign ? mapAssignmentRow(oldAssign) : undefined,
        oldSubmission: oldSub ? mapSubmissionRow(oldSub) : undefined,
        newExpert: newExpertRow ? mapUserRow(newExpertRow) : undefined,
        projectIndustryCode: taskRow.industry_code,
        activeExpertIds: new Set(allRoundUsers.map((r) => r.user_id)),
        reason,
      });

      withTransaction(db, () => {
        db.prepare(
          `UPDATE review_round_expert SET status = 'REPLACED', replaced_by_user_id = ?, replace_reason = ? WHERE id = ?`,
        ).run(newUserId, reason, oldAssign!.id);

        if (oldSub) {
          db.prepare(`UPDATE review_submission SET status = 'DISCARDED', updated_at = datetime('now') WHERE id = ?`).run(oldSub.id);
        }

        db.prepare(
          `INSERT INTO review_round_expert (id, round_id, user_id, assign_mode, status, assigned_by)
           VALUES (?, ?, ?, 'REPLACEMENT', 'ASSIGNED', ?)`,
        ).run(crypto.randomUUID(), roundId, newUserId, actor.id);

        recordAuditLog(db, {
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

        enqueueOutboxEvent(db, {
          eventType: 'EXPERT_REPLACED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: taskRow.project_id,
            projectName: taskRow.project_name,
            taskTitle: taskRow.display_name,
            roundId,
            roundNo: roundRow.round_no,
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

  router.post('/rounds/:roundId/complete', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const roundId = String(req.params.roundId);
      const summaryComment = typeof req.body?.summaryComment === 'string' ? req.body.summaryComment.trim() : null;

      const roundRow = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      if (!roundRow) throw new DomainError('NOT_FOUND', '未找到评审');

      const taskRow = db.prepare(`SELECT * FROM review_task WHERE id = ?`).get(roundRow.task_id) as Record<string, any>;
      const projRow = db.prepare(`SELECT * FROM project WHERE id = ?`).get(taskRow.project_id) as Record<string, any>;
      const rubricRow = db.prepare(`SELECT schema_json FROM skill_package WHERE id = ?`).get(roundRow.rubric_package_id) as {
        schema_json: string;
      };
      const maxRounds = JSON.parse(rubricRow.schema_json).scoringRule?.maxRounds ?? 3;

      const assignments = (
        db.prepare(`SELECT * FROM review_round_expert WHERE round_id = ?`).all(roundId) as Array<Record<string, any>>
      ).map(mapAssignmentRow);
      const submissions = (
        db.prepare(`SELECT * FROM review_submission WHERE round_id = ?`).all(roundId) as Array<Record<string, any>>
      ).map(mapSubmissionRow);

      const completion = computeRoundCompletion({
        round: mapRoundRow(roundRow),
        assignments,
        submissions,
        maxRounds,
      });

      let reactionResult: ReturnType<typeof computeNodeReactionPlan> | null = null;

      withTransaction(db, () => {
        db.prepare(
          `UPDATE review_round
           SET status = 'COMPLETED', submitted_expert_count = ?, avg_score = ?, final_score = ?, is_capped = ?, is_passed = ?,
               summary_comment = ?, completed_by = ?, completed_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`,
        ).run(
          completion.submittedExpertCount,
          completion.result.avgScore,
          completion.result.finalScore,
          completion.result.capped ? 1 : 0,
          completion.result.passed ? 1 : 0,
          summaryComment,
          actor.id,
          roundId,
        );

        db.prepare(
          `UPDATE review_task SET status = ?, current_round_id = ?, updated_at = datetime('now') WHERE id = ?`,
        ).run(completion.nextTaskStatus, roundId, taskRow.id);

        // Same-transaction Process reaction (OnReviewTaskResultChanged)
        const orderedNodes = (
          db.prepare(`SELECT * FROM project_node WHERE project_id = ? ORDER BY stage_order ASC`).all(projRow.id) as Array<Record<string, any>>
        ).map(mapNodeRow);
        const nodeTaskStatuses = (
          db.prepare(`SELECT status FROM review_task WHERE node_id = ?`).all(taskRow.node_id) as Array<{ status: ReviewTaskStatus }>
        ).map((t) => t.status);
        const allProjTaskStatuses = (
          db.prepare(`SELECT status FROM review_task WHERE project_id = ?`).all(projRow.id) as Array<{ status: ReviewTaskStatus }>
        ).map((t) => t.status);

        reactionResult = computeNodeReactionPlan(
          mapProjectRow(projRow),
          orderedNodes,
          taskRow.node_id,
          nodeTaskStatuses,
          allProjTaskStatuses,
        );

        applyReactionToDb(db, projRow, taskRow.node_id, reactionResult, traceId, actor.id, actor.platformRole);

        recordAuditLog(db, {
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

        enqueueOutboxEvent(db, {
          eventType: 'ROUND_COMPLETED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: projRow.id,
            projectName: projRow.name,
            taskTitle: taskRow.display_name,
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

  router.get('/rounds/:roundId/result', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      if (user.platformRole === 'SYS_ADMIN') {
        throw new DomainError('FORBIDDEN_ROLE', '系统管理员无权查看评审分数与结果');
      }
      const payload = buildRoundResultData(db, String(req.params.roundId));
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
      const data = buildRoundResultData(db, String(req.params.roundId));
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

  router.post('/rounds/:roundId/withdraw', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const roundId = String(req.params.roundId);
      const reason = String(req.body?.reason ?? '').trim();

      const roundRow = db.prepare(`SELECT * FROM review_round WHERE id = ?`).get(roundId) as Record<string, any> | undefined;
      if (!roundRow) throw new DomainError('NOT_FOUND', '未找到评审');

      const taskRow = db.prepare(`SELECT * FROM review_task WHERE id = ?`).get(roundRow.task_id) as Record<string, any>;
      const projRow = db.prepare(`SELECT * FROM project WHERE id = ?`).get(taskRow.project_id) as Record<string, any>;
      const orderedNodes = (
        db.prepare(`SELECT * FROM project_node WHERE project_id = ? ORDER BY stage_order ASC`).all(projRow.id) as Array<Record<string, any>>
      ).map(mapNodeRow);
      const nodeIdx = orderedNodes.findIndex((n) => n.id === taskRow.node_id);
      const node = orderedNodes[nodeIdx];
      const nextNode = nodeIdx + 1 < orderedNodes.length ? orderedNodes[nodeIdx + 1] : undefined;

      assertCanVoidRound({
        task: mapTaskRow(taskRow),
        round: mapRoundRow(roundRow),
        node,
        nextNode,
        reason,
      });

      const prevRound = db
        .prepare(
          `SELECT id FROM review_round WHERE task_id = ? AND status = 'COMPLETED' AND id <> ? ORDER BY round_no DESC LIMIT 1`,
        )
        .get(taskRow.id, roundId) as { id: string } | undefined;

      const restoredTaskStatus: ReviewTaskStatus = prevRound ? 'FAILED' : 'WAITING';
      const restoredCurrentRoundId = prevRound ? prevRound.id : null;

      let reactionResult: ReturnType<typeof computeNodeReactionPlan> | null = null;
      const assignedExperts = db
        .prepare(`SELECT user_id FROM review_round_expert WHERE round_id = ? AND status = 'ASSIGNED'`)
        .all(roundId) as Array<{ user_id: string }>;

      withTransaction(db, () => {
        db.prepare(
          `UPDATE review_round
           SET status = 'VOIDED', void_reason = ?, voided_by = ?, voided_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`,
        ).run(reason, actor.id, roundId);

        db.prepare(
          `UPDATE review_task SET status = ?, current_round_id = ?, updated_at = datetime('now') WHERE id = ?`,
        ).run(restoredTaskStatus, restoredCurrentRoundId, taskRow.id);

        const nodeTaskStatuses = (
          db.prepare(`SELECT status FROM review_task WHERE node_id = ?`).all(taskRow.node_id) as Array<{ status: ReviewTaskStatus }>
        ).map((t) => t.status);
        const allProjTaskStatuses = (
          db.prepare(`SELECT status FROM review_task WHERE project_id = ?`).all(projRow.id) as Array<{ status: ReviewTaskStatus }>
        ).map((t) => t.status);

        reactionResult = computeNodeReactionPlan(
          mapProjectRow(projRow),
          orderedNodes,
          taskRow.node_id,
          nodeTaskStatuses,
          allProjTaskStatuses,
        );

        applyReactionToDb(db, projRow, taskRow.node_id, reactionResult, traceId, actor.id, actor.platformRole);

        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'ROUND_VOIDED',
          targetType: 'REVIEW_ROUND',
          targetId: roundId,
          reason,
          diffSnapshot: {
            roundId,
            roundNo: roundRow.round_no,
            previousStatus: 'COMPLETED',
            avgScore: roundRow.avg_score,
            finalScore: roundRow.final_score,
            isPassed: Boolean(roundRow.is_passed),
            taskStatusBefore: taskRow.status,
            taskStatusAfter: restoredTaskStatus,
            currentRoundAfter: restoredCurrentRoundId,
          },
          clientIp: req.ip,
        });

        enqueueOutboxEvent(db, {
          eventType: 'ROUND_VOIDED',
          aggregateType: 'REVIEW_ROUND',
          aggregateId: roundId,
          payload: {
            projectId: projRow.id,
            projectName: projRow.name,
            taskTitle: taskRow.display_name,
            roundId,
            roundNo: roundRow.round_no,
            reason,
            expertIds: assignedExperts.map((e) => e.user_id),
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
  router.post('/artifacts/upload', requireAuth, uploadMem.single('file'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const projectId = String(req.body?.projectId ?? '').trim();
      if (!projectId) throw new DomainError('VALIDATION_ERROR', '缺少 projectId');
      if (!req.file) throw new DomainError('VALIDATION_ERROR', '请选择需要上传的文件');

      const proj = db.prepare(`SELECT * FROM project WHERE id = ?`).get(projectId) as Record<string, any> | undefined;
      if (!proj) throw new DomainError('NOT_FOUND', '未找到目标项目');

      const isMember = Boolean(
        db.prepare(`SELECT 1 FROM project_member WHERE project_id = ? AND user_id = ?`).get(projectId, actor.id),
      );
      if (actor.platformRole !== 'BIZ_ADMIN' && !isMember) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或本项目成员可以上传评审材料');
      }

      const maxSizeMb = getSysConfigValue<number>(db, 'upload.maxSizeMb', 50);
      const allowedExts = getSysConfigValue<string[]>(db, 'upload.allowedExts', [
        '.pdf',
        '.docx',
        '.pptx',
        '.xlsx',
        '.csv',
        '.txt',
        '.md',
        '.png',
        '.jpg',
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
      db.prepare(
        `INSERT INTO artifact (id, project_id, file_name, file_ext, mime_type, file_size_bytes, file_hash, storage_uri, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        artifactId,
        projectId,
        originalName,
        stored.fileExt,
        req.file.mimetype || 'application/octet-stream',
        stored.fileSizeBytes,
        stored.fileHash,
        stored.storageUri,
        actor.id,
      );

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

  router.get('/artifacts/:artifactId/download', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const artifactId = String(req.params.artifactId);
      const art = db.prepare(`SELECT * FROM artifact WHERE id = ?`).get(artifactId) as Record<string, any> | undefined;
      if (!art) throw new DomainError('NOT_FOUND', '未找到材料文件');

      const proj = db.prepare(`SELECT * FROM project WHERE id = ?`).get(art.project_id) as Record<string, any>;
      const isMember = Boolean(
        db.prepare(`SELECT 1 FROM project_member WHERE project_id = ? AND user_id = ?`).get(proj.id, user.id),
      );
      const isRoundExpert = Boolean(
        db
          .prepare(
            `SELECT 1 FROM review_round_artifact ra
             JOIN review_round_expert rre ON rre.round_id = ra.round_id
             WHERE ra.artifact_id = ? AND rre.user_id = ? AND rre.status = 'ASSIGNED' LIMIT 1`,
          )
          .get(artifactId, user.id),
      );

      if (user.platformRole !== 'BIZ_ADMIN' && !isMember && !isRoundExpert) {
        throw new DomainError('FORBIDDEN_ROLE', '无权下载该评审材料');
      }

      const diskPath = resolveArtifactDiskPath(art.storage_uri);
      if (!fs.existsSync(diskPath)) {
        throw new DomainError('NOT_FOUND', '物理文件不存在或已被归档清理');
      }

      res.setHeader('Content-Type', art.mime_type || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(art.file_name)}`);
      fs.createReadStream(diskPath).pipe(res);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/jobs/:jobId', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const jobId = Number(req.params.jobId);
      const job = db.prepare(`SELECT * FROM async_job WHERE id = ?`).get(jobId) as Record<string, any> | undefined;
      if (!job) throw new DomainError('NOT_FOUND', '未找到后台作业');
      if (user.platformRole !== 'SYS_ADMIN' && job.created_by && job.created_by !== user.id) {
        throw new DomainError('FORBIDDEN_ROLE', '无权查看他人提交的后台作业');
      }
      sendOk(req, res, {
        jobId: job.id,
        jobType: job.job_type,
        status: job.status,
        result: job.result_json ? JSON.parse(job.result_json) : null,
        errorMessage: job.last_error,
        createdAt: job.created_at,
        updatedAt: job.updated_at,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/notifications', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const isReadParam = req.query.isRead;
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));

      const conditions = ['recipient_id = ?'];
      const args: any[] = [user.id];
      if (isReadParam === 'true') conditions.push('is_read = 1');
      if (isReadParam === 'false') conditions.push('is_read = 0');

      const whereSql = conditions.join(' AND ');
      const total = (db.prepare(`SELECT COUNT(*) AS c FROM sys_notification WHERE ${whereSql}`).get(...args) as { c: number }).c;
      const rows = db
        .prepare(`SELECT * FROM sys_notification WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
        .all(...args, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;

      sendOk(req, res, {
        items: rows.map((n) => ({
          id: n.id,
          category: n.category,
          title: n.title,
          content: n.content,
          targetUrl: n.target_url,
          refEntityId: n.ref_entity_id,
          isRead: Boolean(n.is_read),
          createdAt: n.created_at,
        })),
        total,
        page,
        pageSize,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/notifications/:notificationId/read', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const id = String(req.params.notificationId);
      const row = db.prepare(`SELECT recipient_id FROM sys_notification WHERE id = ?`).get(id) as
        | { recipient_id: string }
        | undefined;
      if (!row) throw new DomainError('NOT_FOUND', '未找到通知');
      if (row.recipient_id !== user.id) throw new DomainError('FORBIDDEN_ROLE', '无权操作他人通知');
      db.prepare(`UPDATE sys_notification SET is_read = 1 WHERE id = ?`).run(id);
      sendOk(req, res, { read: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/notifications/read-all', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      db.prepare(`UPDATE sys_notification SET is_read = 1 WHERE recipient_id = ? AND is_read = 0`).run(user.id);
      sendOk(req, res, { readAll: true });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // Actionable todos summary for current user's dashboard
  router.get('/todos/summary', requireAuth, (req, res) => {
    try {
      const user = (req as AuthedRequest).currentUser!;
      const myScoringRounds = db
        .prepare(
          `SELECT rr.id AS roundId, rr.round_no AS roundNo, rr.score_cap AS scoreCap,
                  rt.display_name AS taskTitle, p.id AS projectId, p.name AS projectName, p.project_code AS projectCode,
                  pn.stage_name AS stageName,
                  COALESCE(rs.status, 'NOT_STARTED') AS submissionStatus, rs.last_return_reason AS lastReturnReason
           FROM review_round_expert rre
           JOIN review_round rr ON rr.id = rre.round_id
           JOIN review_task rt ON rt.id = rr.task_id
           JOIN project p ON p.id = rt.project_id
           JOIN project_node pn ON pn.id = rt.node_id
           LEFT JOIN review_submission rs
             ON rs.round_id = rr.id AND rs.reviewer_type = 'HUMAN' AND rs.reviewer_id = rre.user_id AND rs.status <> 'DISCARDED'
           WHERE rre.user_id = ? AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING'
           ORDER BY rr.created_at DESC`,
        )
        .all(user.id);

      let waitingTasks: any[] = [];
      let readyToCompleteRounds: any[] = [];

      if (user.platformRole === 'BIZ_ADMIN') {
        waitingTasks = db
          .prepare(
            `SELECT rt.id AS taskId, rt.display_name AS taskTitle, p.id AS projectId, p.name AS projectName, p.project_code AS projectCode, pn.stage_name AS stageName
             FROM review_task rt
             JOIN project p ON p.id = rt.project_id
             JOIN project_node pn ON pn.id = rt.node_id
             WHERE rt.status = 'WAITING' AND p.status = 'IN_PROGRESS'
             ORDER BY rt.updated_at DESC`,
          )
          .all();

        const scoringRounds = db
          .prepare(
            `SELECT rr.id AS roundId, rr.round_no AS roundNo, rt.display_name AS taskTitle, p.id AS projectId, p.name AS projectName, pn.stage_name AS stageName,
                    (SELECT COUNT(*) FROM review_round_expert rre WHERE rre.round_id = rr.id AND rre.status = 'ASSIGNED') AS expert_total,
                    (SELECT COUNT(*) FROM review_submission rs WHERE rs.round_id = rr.id AND rs.reviewer_type = 'HUMAN' AND rs.status = 'SUBMITTED') AS expert_submitted
             FROM review_round rr
             JOIN review_task rt ON rt.id = rr.task_id
             JOIN project p ON p.id = rt.project_id
             JOIN project_node pn ON pn.id = rt.node_id
             WHERE rr.status = 'SCORING'`,
          )
          .all() as Array<Record<string, any>>;

        readyToCompleteRounds = scoringRounds.map((r) => ({
          roundId: r.roundId,
          roundNo: r.roundNo,
          taskTitle: r.taskTitle,
          projectId: r.projectId,
          projectName: r.projectName,
          stageName: r.stageName,
          expertTotal: r.expert_total,
          expertSubmitted: r.expert_submitted,
          allSubmitted: r.expert_total > 0 && r.expert_submitted >= r.expert_total,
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

function buildRoundResultData(db: DbClient, roundId: string) {
  const round = db
    .prepare(
      `SELECT rr.*, rt.project_id, rt.node_id, rt.display_name AS task_title,
              p.project_code, p.name AS project_name, pn.stage_name
       FROM review_round rr
       JOIN review_task rt ON rt.id = rr.task_id
       JOIN project p ON p.id = rt.project_id
       JOIN project_node pn ON pn.id = rt.node_id
       WHERE rr.id = ?`,
    )
    .get(roundId) as Record<string, any> | undefined;
  if (!round) throw new DomainError('NOT_FOUND', '未找到评审记录');

  if (round.status === 'SCORING') {
    throw new DomainError('SCORING_IN_PROGRESS', '专家仍在打分中，出分前不可查看得分结果或导出');
  }

  const rubricRow = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(round.rubric_package_id) as Record<string, any>;
  const rubric: ScoringRubricSchemaDTO = JSON.parse(rubricRow.schema_json);

  const subRows = db
    .prepare(
      `SELECT rs.*, u.display_name, u.dept_code, u.industry_code
       FROM review_submission rs
       JOIN sys_user u ON u.id = rs.reviewer_id
       WHERE rs.round_id = ? AND rs.reviewer_type = 'HUMAN' AND rs.status = 'SUBMITTED'
       ORDER BY rs.submitted_at ASC`,
    )
    .all(roundId) as Array<Record<string, any>>;

  const experts = subRows.map((s) => ({
    submissionId: s.id,
    userId: s.reviewer_id,
    displayName: s.display_name,
    deptCode: s.dept_code,
    industryCode: s.industry_code,
    totalScore: s.total_score as number,
    overallComment: s.overall_comment as string,
    scores: JSON.parse(s.scores_json) as SubmissionScoresDTO,
    submittedAt: s.submitted_at as string,
  }));

  const { itemAverages, dimensionAverages } = calculateItemAverages(
    rubric,
    experts.map((e) => e.scores),
  );

  return {
    roundId: round.id,
    taskId: round.task_id,
    projectId: round.project_id,
    projectCode: round.project_code,
    projectName: round.project_name,
    stageName: round.stage_name,
    taskTitle: round.task_title,
    roundNo: round.round_no,
    status: round.status,
    avgScore: round.avg_score as number,
    scoreCap: round.score_cap as number,
    finalScore: round.final_score as number,
    passScore: round.pass_score as number,
    isCapped: Boolean(round.is_capped),
    isPassed: Boolean(round.is_passed),
    summaryComment: round.summary_comment as string | null,
    voidReason: round.void_reason as string | null,
    completedAt: round.completed_at as string | null,
    rubricName: rubricRow.name as string,
    rubricVersion: rubricRow.version as string,
    rubric,
    itemAverages,
    dimensionAverages,
    experts,
  };
}

function applyReactionToDb(
  db: DbClient,
  projRow: Record<string, any>,
  nodeId: string,
  plan: ReturnType<typeof computeNodeReactionPlan>,
  traceId: string,
  actorId: string,
  actorRole: string,
) {
  db.prepare(
    `UPDATE project_node
     SET node_status = ?, completed_at = CASE WHEN ? = 'COMPLETED' THEN datetime('now') ELSE NULL END, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(plan.newNodeStatus, plan.newNodeStatus, nodeId);

  if (plan.nextNodePatch) {
    db.prepare(`UPDATE project_node SET node_status = ?, updated_at = datetime('now') WHERE id = ?`).run(
      plan.nextNodePatch.newStatus,
      plan.nextNodePatch.nodeId,
    );
  }

  db.prepare(`UPDATE project SET status = ?, current_node_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
    plan.newProjectStatus,
    plan.newCurrentNodeId,
    projRow.id,
  );

  if (plan.auditAction) {
    recordAuditLog(db, {
      traceId,
      actorId,
      actorRole,
      action: plan.auditAction,
      targetType: plan.auditAction === 'NODE_COMPLETED' ? 'PROJECT_NODE' : 'PROJECT',
      targetId: plan.auditAction === 'NODE_COMPLETED' ? nodeId : projRow.id,
      diffSnapshot: { newProjectStatus: plan.newProjectStatus, newNodeStatus: plan.newNodeStatus },
    });

    const nodeInfo = db.prepare(`SELECT stage_name FROM project_node WHERE id = ?`).get(nodeId) as { stage_name: string };
    enqueueOutboxEvent(db, {
      eventType: plan.auditAction,
      aggregateType: 'PROJECT',
      aggregateId: projRow.id,
      payload: {
        projectId: projRow.id,
        projectName: projRow.name,
        stageName: nodeInfo?.stage_name ?? '',
        projectCompleted: plan.newProjectStatus === 'COMPLETED',
      },
    });
  }
}

function getExpertCandidates(db: DbClient, projectIndustryCode: string) {
  const rows = db
    .prepare(
      `SELECT u.id, u.display_name, u.dept_code, u.industry_code,
              (SELECT COUNT(*) FROM review_round_expert rre
               JOIN review_round rr ON rr.id = rre.round_id
               WHERE rre.user_id = u.id AND rre.status = 'ASSIGNED' AND rr.status = 'SCORING') AS pending_count
       FROM sys_user u
       WHERE u.is_expert = 1 AND u.status = 'ACTIVE' AND u.industry_code <> ?
       ORDER BY pending_count ASC, u.display_name ASC`,
    )
    .all(projectIndustryCode) as Array<Record<string, any>>;

  return rows.map((r) => ({
    userId: r.id as string,
    displayName: r.display_name as string,
    deptCode: r.dept_code as string,
    industryCode: r.industry_code as string,
    pendingCount: r.pending_count as number,
  }));
}

function canViewProject(user: UserRecord, proj: Record<string, any>, isMember: boolean, isExpert: boolean): boolean {
  if (user.platformRole === 'SYS_ADMIN' || user.platformRole === 'BIZ_ADMIN') return true;
  if (isMember || isExpert) return true;
  if (proj.visibility_scope === 'PUBLIC_INTERNAL') return true;
  if (proj.visibility_scope === 'DEPT_ONLY') return proj.dept_code === user.deptCode;
  return false;
}

function mapUserRow(r: Record<string, any>): UserRecord {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    empNo: r.emp_no,
    deptCode: r.dept_code,
    industryCode: r.industry_code,
    isExpert: Boolean(r.is_expert),
    platformRole: r.platform_role,
    status: r.status,
    failedLoginAttempts: r.failed_login_attempts,
    lockedUntil: r.locked_until,
    mustChangePwd: Boolean(r.must_change_pwd),
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
  };
}

function mapProjectRow(p: Record<string, any>): ProjectRecord {
  return {
    id: p.id,
    projectCode: p.project_code,
    name: p.name,
    description: p.description,
    deptCode: p.dept_code,
    industryCode: p.industry_code,
    ownerId: p.owner_id,
    currentNodeId: p.current_node_id,
    status: p.status,
    visibilityScope: p.visibility_scope,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  };
}

function mapNodeRow(n: Record<string, any>): ProjectNodeRecord {
  return {
    id: n.id,
    projectId: n.project_id,
    stageCode: n.stage_code,
    stageName: n.stage_name,
    stageOrder: n.stage_order,
    nodeStatus: n.node_status,
    submittedBy: n.submitted_by,
    submittedAt: n.submitted_at,
    completedAt: n.completed_at,
  };
}

function mapTaskRow(t: Record<string, any>): ReviewTaskRecord {
  return {
    id: t.id,
    projectId: t.project_id,
    nodeId: t.node_id,
    packageCode: t.package_code,
    displayName: t.display_name,
    sortOrder: t.sort_order,
    rubricPackageId: t.rubric_package_id,
    status: t.status,
    currentRoundId: t.current_round_id,
  };
}

function mapSkillRow(s: Record<string, any>): SkillPackageRecord {
  return {
    id: s.id,
    packageCode: s.package_code,
    packageType: s.package_type,
    name: s.name,
    version: s.version,
    status: s.status,
    revision: s.revision,
    schemaJson: JSON.parse(s.schema_json),
    sopMarkdown: s.sop_markdown,
    changeSummary: s.change_summary,
    createdBy: s.created_by,
    publishedBy: s.published_by,
    publishedAt: s.published_at,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  };
}

function mapRoundRow(r: Record<string, any>): ReviewRoundRecord {
  return {
    id: r.id,
    taskId: r.task_id,
    roundNo: r.round_no,
    rubricPackageId: r.rubric_package_id,
    scoreCap: r.score_cap,
    passScore: r.pass_score,
    status: r.status,
    submittedExpertCount: r.submitted_expert_count,
    avgScore: r.avg_score,
    finalScore: r.final_score,
    isCapped: r.is_capped === null ? null : Boolean(r.is_capped),
    isPassed: r.is_passed === null ? null : Boolean(r.is_passed),
    summaryComment: r.summary_comment,
    completedBy: r.completed_by,
    completedAt: r.completed_at,
    voidReason: r.void_reason,
    voidedBy: r.voided_by,
    voidedAt: r.voided_at,
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

function mapAssignmentRow(a: Record<string, any>) {
  return {
    id: a.id,
    roundId: a.round_id,
    userId: a.user_id,
    assignMode: a.assign_mode,
    status: a.status as ExpertAssignStatus,
    replacedByUserId: a.replaced_by_user_id,
    replaceReason: a.replace_reason,
    assignedBy: a.assigned_by,
    assignedAt: a.assigned_at,
  };
}

function mapSubmissionRow(s: Record<string, any>): ReviewSubmissionRecord {
  return {
    id: s.id,
    roundId: s.round_id,
    reviewerType: s.reviewer_type,
    reviewerId: s.reviewer_id,
    agentTraceId: s.agent_trace_id,
    status: s.status,
    scoresJson: JSON.parse(s.scores_json || '{"dimensions":[]}'),
    totalScore: s.total_score,
    overallComment: s.overall_comment ?? '',
    evidenceRefs: JSON.parse(s.evidence_refs || '[]'),
    returnCount: s.return_count ?? 0,
    lastReturnReason: s.last_return_reason,
    submittedAt: s.submitted_at,
    updatedAt: s.updated_at,
  };
}
