import crypto from 'node:crypto';
import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { runRubricCopilot } from '../../../packages/agent-harness/src/rubric-copilot.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repositories.ts';
import { assertCanPublishSkill } from '../../../packages/domain/src/review/actions.ts';
import { extractExcelToMarkdown, extractWordToMarkdown } from '../../../packages/infrastructure/src/doc-extract.ts';
import { RubricSchema, type ScoringRubricSchemaDTO, simulateScoringRule, validateScoringRule } from '../../../packages/rubric-core/src/index.ts';
import {
  type AppEnv,
  authSessionMiddleware,
  readJsonBody,
  readUploadedFile,
  requirePlatformRole,
  sendError,
  sendOk,
} from './middleware.ts';

export function registerSkillsRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/skills', requireAuth, async (c) => {
    try {
      const packageType = String(c.req.query('packageType') ?? '').trim();
      const packageCode = String(c.req.query('packageCode') ?? '').trim();
      const status = String(c.req.query('status') ?? '').trim();
      const page = Math.max(1, Number(c.req.query('page') ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(c.req.query('pageSize') ?? 50)));

      const result = await repos.skills.listSkills({ packageType, packageCode, status, page, pageSize });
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

  app.get('/skills/:skillId', requireAuth, async (c) => {
    try {
      const skill = await repos.skills.findSkillById(String(c.req.param('skillId')));
      if (!skill) {
        throw new DomainError('NOT_FOUND', '未找到评审模板');
      }
      return sendOk(c, skill);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/skills', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const { packageCode, packageType, name, version, cloneFromId } = await readJsonBody(c);
      if (!packageCode || !name || !version) {
        throw new DomainError('VALIDATION_ERROR', '模板编码、名称和版本号不能为空');
      }

      const code = String(packageCode).trim().toUpperCase();
      const ver = String(version).trim();
      const dup = await repos.skills.findSkillByCodeAndVersion(code, ver);
      if (dup) {
        throw new DomainError('VALIDATION_ERROR', `模板编码 ${code} 的版本 ${ver} 已存在`);
      }

      let schemaJson = defaultDraftSchema();
      let sopMarkdown = defaultDraftSop();
      if (cloneFromId) {
        const src = await repos.skills.findSkillById(String(cloneFromId));
        if (!src) throw new DomainError('NOT_FOUND', '未找到被克隆的来源模板');
        schemaJson = src.schemaJson;
        sopMarkdown = src.sopMarkdown;
      }

      const id = crypto.randomUUID();
      await repos.skills.createSkill({
        id,
        packageCode: code,
        packageType: packageType === 'AUDIT_POLICY' ? 'AUDIT_POLICY' : 'SCORING_RUBRIC',
        name: String(name).trim(),
        version: ver,
        schemaJson,
        sopMarkdown,
        createdBy: actor.id,
      });

      const created = await repos.skills.findSkillById(id);
      return sendOk(c, created!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/skills/:skillId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const skillId = String(c.req.param('skillId'));
      const { revision, name, schemaJson, sopMarkdown, changeSummary } = await readJsonBody(c);
      const existing = await repos.skills.findSkillById(skillId);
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
      await repos.skills.updateDraftSkill(skillId, revision, {
        name: name ? String(name).trim() : existing.name,
        schemaJson,
        sopMarkdown: String(sopMarkdown ?? ''),
        changeSummary: changeSummary ?? existing.changeSummary ?? null,
      });

      const updated = await repos.skills.findSkillById(skillId);
      return sendOk(c, {
        skill: updated!,
        validationErrors: check.errors,
        validationWarnings: check.warnings,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/skills/:skillId/scoring-rule/simulate', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const skillId = String(c.req.param('skillId'));
      const existing = await repos.skills.findSkillById(skillId);
      if (!existing) throw new DomainError('NOT_FOUND', '未找到评审模板');

      const { scoringRule, cases } = await readJsonBody(c);
      const targetRule = scoringRule ?? existing.schemaJson.scoringRule;
      const check = validateScoringRule(targetRule);
      if (!check.valid || !check.data) {
        throw new DomainError('VALIDATION_ERROR', check.errors.join('；'), 400, check.errors);
      }

      const samples = simulateScoringRule(check.data, cases);
      return sendOk(c, { scoringRule: check.data, samples });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/skills/:skillId/publish', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const skillId = String(c.req.param('skillId'));
      const { changeSummary } = await readJsonBody(c);
      const skillRecord = await repos.skills.findSkillById(skillId);
      if (!skillRecord) throw new DomainError('NOT_FOUND', '未找到评审模板');

      assertCanPublishSkill(skillRecord);

      await repos.runInTx(async (tx) => {
        await tx.skills.publishSkill(skillId, actor.id, changeSummary ?? skillRecord.changeSummary ?? '发布正式版本');
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'SKILL_PUBLISHED',
          targetType: 'SKILL_PACKAGE',
          targetId: skillId,
          reason: changeSummary ?? '发布评审模板',
          diffSnapshot: { packageCode: skillRecord.packageCode, version: skillRecord.version },
          clientIp: c.get('clientIp'),
        });
      });

      const published = await repos.skills.findSkillById(skillId);
      return sendOk(c, published!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/skills/:skillId/archive', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const skillId = String(c.req.param('skillId'));
      const existing = await repos.skills.findSkillById(skillId);
      if (!existing) throw new DomainError('NOT_FOUND', '未找到评审模板');
      if (existing.status !== 'PUBLISHED') {
        throw new DomainError('INVALID_STATE_TRANSITION', '只有已发布状态的评审模板才能停用');
      }
      await repos.skills.archiveSkill(skillId);
      const updated = await repos.skills.findSkillById(skillId);
      return sendOk(c, updated!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  // Async import old Excel/Word rubric
  app.post('/skills/:skillId/copilot/import', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const skillId = String(c.req.param('skillId'));
      const existing = await repos.skills.findSkillById(skillId);
      if (!existing) throw new DomainError('NOT_FOUND', '未找到评审模板');
      if (existing.status !== 'DRAFT') throw new DomainError('INVALID_STATE_TRANSITION', '仅草稿状态支持 AI 导入覆盖');

      const { file, buffer } = await readUploadedFile(c, 20 * 1024 * 1024);
      if (!file || !buffer) throw new DomainError('VALIDATION_ERROR', '请上传 .xlsx 或 .docx 文件');

      const nameLower = file.name.toLowerCase();
      let extractedText = '';
      if (nameLower.endsWith('.xlsx')) {
        extractedText = await extractExcelToMarkdown(buffer);
      } else if (nameLower.endsWith('.docx')) {
        extractedText = await extractWordToMarkdown(buffer);
      } else {
        throw new DomainError('VALIDATION_ERROR', '仅支持 .xlsx 或 .docx 格式的旧评审表');
      }

      const jobId = await repos.jobs.enqueueJob(
        'RUBRIC_IMPORT',
        {
          skillId,
          traceId,
          extractedText,
          currentSchemaJson: existing.schemaJson,
          currentSopMarkdown: existing.sopMarkdown,
        },
        actor.id,
      );

      return sendOk(c, { jobId }, 202);
    } catch (err) {
      return sendError(c, err);
    }
  });

  // SSE interactive copilot chat
  app.post('/skills/:skillId/copilot/chat', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    const actor = c.get('currentUser')!;
    const traceId = c.get('traceId');
    const skillId = String(c.req.param('skillId'));

    try {
      const existing = await repos.skills.findSkillById(skillId);
      if (!existing) throw new DomainError('NOT_FOUND', '未找到评审模板');
      if (existing.status !== 'DRAFT') throw new DomainError('INVALID_STATE_TRANSITION', '仅草稿状态可使用 AI 助手修改');

      const { message, historyMessages, currentSchemaJson, currentSopMarkdown } = await readJsonBody(c);
      if (typeof message !== 'string' || !message.trim()) {
        throw new DomainError('VALIDATION_ERROR', '请输入对话指令');
      }

      return streamSSE(c, async (stream) => {
        let writeChain = Promise.resolve();
        const enqueueEvent = (event: string, data: unknown) => {
          writeChain = writeChain.then(() =>
            stream.writeSSE({
              event,
              data: JSON.stringify(data),
            }),
          );
        };

        try {
          const result = await runRubricCopilot({
            repos,
            skillId,
            traceId,
            actorId: actor.id,
            message: message.trim(),
            historyMessages: Array.isArray(historyMessages) ? historyMessages.slice(-12) : [],
            currentSchemaJson: currentSchemaJson ?? existing.schemaJson,
            currentSopMarkdown: currentSopMarkdown ?? existing.sopMarkdown,
            onStageProgress: (stage, detail) => {
              enqueueEvent('stage', { stage, detail, traceId });
            },
          });

          enqueueEvent('done', {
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
          await writeChain;
        } catch (err) {
          enqueueEvent('error', {
            message: err instanceof Error ? err.message : '执行失败',
            traceId,
          });
          await writeChain;
        }
      });
    } catch (err) {
      return sendError(c, err);
    }
  });
}

function defaultDraftSchema(): ScoringRubricSchemaDTO {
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
