import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { runRubricCopilot } from '../../../packages/agent-harness/src/rubric-copilot.ts';
import { type DbClient, withTransaction } from '../../../packages/db/src/schema.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import { assertCanPublishSkill } from '../../../packages/domain/src/review/actions.ts';
import { recordAuditLog } from '../../../packages/infrastructure/src/audit.ts';
import { extractExcelToMarkdown, extractWordToMarkdown } from '../../../packages/infrastructure/src/doc-extract.ts';
import { RubricSchema, simulateScoringRule, validateScoringRule } from '../../../packages/rubric-core/src/index.ts';
import { type AuthedRequest, authSessionMiddleware, requirePlatformRole, sendError, sendOk } from './middleware.ts';

const uploadMem = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

export function createSkillsRouter(db: DbClient): Router {
  const router = Router();
  const requireAuth = authSessionMiddleware(db);

  router.get('/skills', requireAuth, (req, res) => {
    try {
      const packageType = String(req.query.packageType ?? '').trim();
      const packageCode = String(req.query.packageCode ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const page = Math.max(1, Number(req.query.page ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 50)));

      const conditions = ['1=1'];
      const args: any[] = [];
      if (packageType) {
        conditions.push('package_type = ?');
        args.push(packageType);
      }
      if (packageCode) {
        conditions.push('package_code = ?');
        args.push(packageCode);
      }
      if (status) {
        conditions.push('status = ?');
        args.push(status);
      }

      const whereSql = conditions.join(' AND ');
      const total = (db.prepare(`SELECT COUNT(*) AS c FROM skill_package WHERE ${whereSql}`).get(...args) as { c: number }).c;
      const rows = db
        .prepare(`SELECT * FROM skill_package WHERE ${whereSql} ORDER BY package_code ASC, created_at DESC LIMIT ? OFFSET ?`)
        .all(...args, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;

      sendOk(req, res, {
        items: rows.map(mapSkillRow),
        total,
        page,
        pageSize,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.get('/skills/:skillId', requireAuth, (req, res) => {
    try {
      const row = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(String(req.params.skillId)) as Record<string, any> | undefined;
      if (!row) {
        throw new DomainError('NOT_FOUND', '未找到评审模板');
      }
      sendOk(req, res, mapSkillRow(row));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/skills', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const { packageCode, packageType, name, version, cloneFromId } = req.body ?? {};
      if (!packageCode || !name || !version) {
        throw new DomainError('VALIDATION_ERROR', '模板编码、名称和版本号不能为空');
      }

      const code = String(packageCode).trim().toUpperCase();
      const ver = String(version).trim();
      const dup = db.prepare(`SELECT id FROM skill_package WHERE package_code = ? AND version = ?`).get(code, ver);
      if (dup) {
        throw new DomainError('VALIDATION_ERROR', `模板编码 ${code} 的版本 ${ver} 已存在`);
      }

      let schemaJson = defaultDraftSchema();
      let sopMarkdown = defaultDraftSop();
      if (cloneFromId) {
        const src = db.prepare(`SELECT schema_json, sop_markdown FROM skill_package WHERE id = ?`).get(String(cloneFromId)) as
          | { schema_json: string; sop_markdown: string }
          | undefined;
        if (!src) throw new DomainError('NOT_FOUND', '未找到被克隆的来源模板');
        schemaJson = JSON.parse(src.schema_json);
        sopMarkdown = src.sop_markdown;
      }

      const id = crypto.randomUUID();
      db.prepare(
        `INSERT INTO skill_package (id, package_code, package_type, name, version, status, revision, schema_json, sop_markdown, created_by)
         VALUES (?, ?, ?, ?, ?, 'DRAFT', 1, ?, ?, ?)`,
      ).run(id, code, packageType === 'AUDIT_POLICY' ? 'AUDIT_POLICY' : 'SCORING_RUBRIC', String(name).trim(), ver, JSON.stringify(schemaJson), sopMarkdown, actor.id);

      const created = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(id) as Record<string, any>;
      sendOk(req, res, mapSkillRow(created));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.put('/skills/:skillId', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const skillId = String(req.params.skillId);
      const { revision, name, schemaJson, sopMarkdown, changeSummary } = req.body ?? {};
      const existing = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any> | undefined;
      if (!existing) {
        throw new DomainError('NOT_FOUND', '未找到评审模板');
      }
      if (existing.status !== 'DRAFT') {
        throw new DomainError('INVALID_STATE_TRANSITION', '已发布或已停用的评审模板不可修改，请基于此版本复制新草稿');
      }
      if (typeof revision !== 'number' || revision !== existing.revision) {
        throw new DomainError('VERSION_CONFLICT', '评审模板草稿已被其他人更新，请刷新后重试');
      }

      const check = RubricSchema.safeParse(schemaJson);
      db.prepare(
        `UPDATE skill_package
         SET name = ?, schema_json = ?, sop_markdown = ?, change_summary = ?, revision = revision + 1, updated_at = datetime('now')
         WHERE id = ? AND revision = ?`,
      ).run(
        name ? String(name).trim() : existing.name,
        JSON.stringify(schemaJson),
        String(sopMarkdown ?? ''),
        changeSummary ?? existing.change_summary,
        skillId,
        revision,
      );

      const updated = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any>;
      sendOk(req, res, {
        skill: mapSkillRow(updated),
        validationErrors: check.errors,
        validationWarnings: check.warnings,
      });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/skills/:skillId/scoring-rule/simulate', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const skillId = String(req.params.skillId);
      const existing = db.prepare(`SELECT schema_json FROM skill_package WHERE id = ?`).get(skillId) as { schema_json: string } | undefined;
      if (!existing) throw new DomainError('NOT_FOUND', '未找到评审模板');

      const { scoringRule, cases } = req.body ?? {};
      const targetRule = scoringRule ?? JSON.parse(existing.schema_json).scoringRule;
      const check = validateScoringRule(targetRule);
      if (!check.valid || !check.data) {
        throw new DomainError('VALIDATION_ERROR', check.errors.join('；'), 400, check.errors);
      }

      const samples = simulateScoringRule(check.data, cases);
      sendOk(req, res, { scoringRule: check.data, samples });
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/skills/:skillId/publish', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const skillId = String(req.params.skillId);
      const { changeSummary } = req.body ?? {};
      const row = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any> | undefined;
      if (!row) throw new DomainError('NOT_FOUND', '未找到评审模板');

      const skillRecord = mapSkillRow(row);
      assertCanPublishSkill(skillRecord);

      withTransaction(db, () => {
        db.prepare(
          `UPDATE skill_package
           SET status = 'PUBLISHED', change_summary = ?, published_by = ?, published_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`,
        ).run(changeSummary ?? skillRecord.changeSummary ?? '发布正式版本', actor.id, skillId);

        recordAuditLog(db, {
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'SKILL_PUBLISHED',
          targetType: 'SKILL_PACKAGE',
          targetId: skillId,
          reason: changeSummary ?? '发布评审模板',
          diffSnapshot: { packageCode: skillRecord.packageCode, version: skillRecord.version },
          clientIp: req.ip,
        });
      });

      const published = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any>;
      sendOk(req, res, mapSkillRow(published));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  router.post('/skills/:skillId/archive', requireAuth, requirePlatformRole('BIZ_ADMIN'), (req, res) => {
    try {
      const skillId = String(req.params.skillId);
      const row = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any> | undefined;
      if (!row) throw new DomainError('NOT_FOUND', '未找到评审模板');
      if (row.status !== 'PUBLISHED') {
        throw new DomainError('INVALID_STATE_TRANSITION', '只有已发布状态的评审模板才能停用');
      }
      db.prepare(`UPDATE skill_package SET status = 'ARCHIVED', updated_at = datetime('now') WHERE id = ?`).run(skillId);
      const updated = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any>;
      sendOk(req, res, mapSkillRow(updated));
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // Async import old Excel/Word rubric
  router.post('/skills/:skillId/copilot/import', requireAuth, requirePlatformRole('BIZ_ADMIN'), uploadMem.single('file'), async (req, res) => {
    try {
      const actor = (req as AuthedRequest).currentUser!;
      const traceId = (req as AuthedRequest).traceId;
      const skillId = String(req.params.skillId);
      const row = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any> | undefined;
      if (!row) throw new DomainError('NOT_FOUND', '未找到评审模板');
      if (row.status !== 'DRAFT') throw new DomainError('INVALID_STATE_TRANSITION', '仅草稿状态支持 AI 导入覆盖');
      if (!req.file) throw new DomainError('VALIDATION_ERROR', '请上传 .xlsx 或 .docx 文件');

      const nameLower = req.file.originalname.toLowerCase();
      let extractedText = '';
      if (nameLower.endsWith('.xlsx')) {
        extractedText = await extractExcelToMarkdown(req.file.buffer);
      } else if (nameLower.endsWith('.docx')) {
        extractedText = await extractWordToMarkdown(req.file.buffer);
      } else {
        throw new DomainError('VALIDATION_ERROR', '仅支持 .xlsx 或 .docx 格式的旧评审表');
      }

      const jobInsert = db
        .prepare(`INSERT INTO async_job (job_type, payload_json, created_by) VALUES ('RUBRIC_IMPORT', ?, ?)`)
        .run(
          JSON.stringify({
            skillId,
            traceId,
            extractedText,
            currentSchemaJson: JSON.parse(row.schema_json),
            currentSopMarkdown: row.sop_markdown,
          }),
          actor.id,
        );

      sendOk(req, res, { jobId: Number(jobInsert.lastInsertRowid) }, 202);
    } catch (err) {
      sendError(req, res, err);
    }
  });

  // SSE interactive copilot chat
  router.post('/skills/:skillId/copilot/chat', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (req, res) => {
    const actor = (req as AuthedRequest).currentUser!;
    const traceId = (req as AuthedRequest).traceId;
    const skillId = String(req.params.skillId);

    try {
      const row = db.prepare(`SELECT * FROM skill_package WHERE id = ?`).get(skillId) as Record<string, any> | undefined;
      if (!row) throw new DomainError('NOT_FOUND', '未找到评审模板');
      if (row.status !== 'DRAFT') throw new DomainError('INVALID_STATE_TRANSITION', '仅草稿状态可使用 AI 助手修改');

      const { message, historyMessages, currentSchemaJson, currentSopMarkdown } = req.body ?? {};
      if (typeof message !== 'string' || !message.trim()) {
        throw new DomainError('VALIDATION_ERROR', '请输入对话指令');
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      const pushEvent = (event: string, data: unknown) => {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const result = await runRubricCopilot({
        db,
        skillId,
        traceId,
        actorId: actor.id,
        message: message.trim(),
        historyMessages: Array.isArray(historyMessages) ? historyMessages.slice(-12) : [],
        currentSchemaJson: currentSchemaJson ?? JSON.parse(row.schema_json),
        currentSopMarkdown: currentSopMarkdown ?? row.sop_markdown,
        onStageProgress: (stage, detail) => {
          pushEvent('stage', { stage, detail, traceId });
        },
      });

      pushEvent('done', {
        traceId,
        traceRecordId: result.traceRecordId,
        status: result.status,
        assistantMessage: result.assistantMessage,
        appliedTools: result.appliedTools,
        fallbackUsed: result.fallbackUsed,
        errors: result.errors,
        schemaJson: result.output?.schemaJson,
        sopMarkdown: result.output?.sopMarkdown,
        unsupportedNotice: result.output?.unsupportedNotice,
      });
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        sendError(req, res, err);
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ message: err instanceof Error ? err.message : '执行失败', traceId })}\n\n`);
        res.end();
      }
    }
  });

  return router;
}

function mapSkillRow(r: Record<string, any>) {
  return {
    id: r.id,
    packageCode: r.package_code,
    packageType: r.package_type,
    name: r.name,
    version: r.version,
    status: r.status,
    revision: r.revision,
    schemaJson: JSON.parse(r.schema_json),
    sopMarkdown: r.sop_markdown,
    changeSummary: r.change_summary,
    createdBy: r.created_by,
    publishedBy: r.published_by,
    publishedAt: r.published_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function defaultDraftSchema() {
  return {
    schemaVersion: '1.0' as const,
    maxTotalScore: 100 as const,
    scoreStep: 0.5,
    requireOverallComment: true,
    scoringRule: {
      maxRounds: 3,
      roundScoreCaps: [100, 85, 85],
      passScore: 85,
    },
    dimensions: [
      {
        dimensionId: 'dim_main',
        title: '一、方案与交付质量',
        maxScore: 100,
        items: [
          {
            itemId: 'item_01',
            title: '方案完整性与落地可行性',
            categoryTag: 'ARCHITECTURE',
            maxScore: 50,
            requireCommentBelowRatio: 0.8,
            sopAnchor: 'item_01',
          },
          {
            itemId: 'item_02',
            title: '安全合规与内网运维保障',
            categoryTag: 'SECURITY',
            maxScore: 50,
            requireCommentBelowRatio: 0.8,
            sopAnchor: 'item_02',
          },
        ],
      },
    ],
  };
}

function defaultDraftSop() {
  return [
    '<!-- item:item_01 -->\n### 方案完整性与落地可行性（50分）\n- 请依据交付物评估总体可行性与实施边界。',
    '<!-- item:item_02 -->\n### 安全合规与内网运维保障（50分）\n- 请评估权限隔离、审计留痕与容灾备份措施。',
  ].join('\n\n');
}
