import crypto from 'node:crypto';
import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  compileExcelToRubric,
  runHybridRubricCopilot,
} from '../../../packages/agent-harness/src/rubric-copilot.ts';
import { assertCanPublishHybridRubric } from '../../../packages/domain/src/activities/review/actions.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import { Query, Req, UploadFields } from '../../../packages/contracts/src/requests.ts';
import type { V5RepositoryContext } from '../../../packages/domain/src/ports/v5-repositories.ts';
import { validateOrderedStages } from '../../../packages/domain/src/skeleton/actions.ts';
import { extractExcelForRubricCompile } from '../../../packages/infrastructure/src/doc-extract.ts';
import {
  HybridRubricSchema,
  type HybridRubricSchemaDTO,
  simulateRubricVerdict,
  upsertSopAnchor,
} from '../../../packages/rubric-core/src/index.ts';
import {
  type AppEnv,
  authSessionMiddleware,
  parseJsonBody,
  parseFormFields,
  parseQuery,
  readUploadedFile,
  requirePlatformRole,
  sendError,
  sendOk,
} from './middleware.ts';

function defaultHybridDraftSchema(): HybridRubricSchemaDTO {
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
      customSummaryNote: '安全合规一票否决项须全票通过，且总分不低于 80 分。',
    },
    defaultRetryPolicy: {
      allowRetry: true,
      maxAttempts: 2,
      attemptScoreCaps: [100, 90],
    },
    dimensions: [
      {
        dimensionId: 'dim_tech',
        title: '一、技术方案与架构质量',
        maxScore: 60,
        items: [
          {
            itemId: 'item_arch',
            title: '系统架构合理性与扩展性',
            itemType: 'SCORE',
            categoryTag: 'ARCHITECTURE',
            sopAnchor: 'item_arch',
            aggregationRule: 'MEAN',
            maxScore: 60,
            requireCommentBelowRatio: 0.8,
          },
        ],
      },
      {
        dimensionId: 'dim_gate',
        title: '二、交付计划与安全红线',
        maxScore: 40,
        items: [
          {
            itemId: 'item_delivery',
            title: '里程碑计划与风险应对预案',
            itemType: 'SCORE',
            categoryTag: 'DELIVERY',
            sopAnchor: 'item_delivery',
            aggregationRule: 'MEAN',
            maxScore: 40,
            requireCommentBelowRatio: 0.8,
          },
          {
            itemId: 'item_sec_veto',
            title: '安全合规与敏感数据隔离红线检查',
            itemType: 'PASS_FAIL',
            categoryTag: 'SECURITY',
            sopAnchor: 'item_sec_veto',
            isGate: true,
            isVeto: true,
            requireCommentWhenFailed: true,
            aggregationRule: 'UNANIMOUS_PASS',
          },
        ],
      },
    ],
  };
}

function defaultHybridSopMarkdown(): string {
  let sop = '';
  sop = upsertSopAnchor(
    sop,
    'item_arch',
    '### 系统架构合理性与扩展性（60分）\n- 评估核心链路设计、模块解耦及单点冗余能力。',
  );
  sop = upsertSopAnchor(
    sop,
    'item_delivery',
    '### 里程碑计划与风险应对预案（40分）\n- 评估排期合理性、验收标准及回滚预案。',
  );
  sop = upsertSopAnchor(
    sop,
    'item_sec_veto',
    '### 安全合规红线（一票否决）\n- 严禁硬编码密钥或越权接口；任意专家判不通过即本轮失败。',
  );
  return sop;
}

export function registerStagesAndRubricsRoutes(
  app: Hono<AppEnv>,
  repos: V5RepositoryContext,
): void {
  const requireAuth = authSessionMiddleware(repos);

  // ==================== 3.2 Ordered Stage Catalog ====================
  app.get('/stages', requireAuth, async (c) => {
    try {
      const q = parseQuery(c, Query.includeInactive);
      const includeInactive = q.includeInactive === true;
      const [stages, usedCodes] = await Promise.all([
        repos.stages.listStageDefinitions(includeInactive),
        repos.stages.listUsedStageCodes(),
      ]);
      const usedSet = new Set(usedCodes);
      const revision = stages.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 1);

      return sendOk(c, {
        revision,
        stages: stages.map((s) => ({
          ...s,
          isUsed: usedSet.has(s.stageCode),
        })),
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/stages', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const body = await parseJsonBody(c, Req.replaceStages);
      const rawStages = Array.isArray(body.stages) ? body.stages : [];

      const [existingStages, usedCodes] = await Promise.all([
        repos.stages.listStageDefinitions(true),
        repos.stages.listUsedStageCodes(),
      ]);
      const validated = validateOrderedStages(rawStages, new Set(usedCodes));
      const currentRev = existingStages.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 0);
      const nextRevision = currentRev + 1;

      await repos.runInTx(async (tx) => {
        await tx.stages.replaceStageDefinitions({
          stages: validated,
          nextRevision,
          actorId: actor.id,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'STAGES_UPDATED',
          targetType: 'STAGE_DEFINITION',
          targetId: 'GLOBAL_STAGES',
          diffSnapshot: { revision: nextRevision, count: validated.length },
          clientIp: c.get('clientIp'),
        });
      });

      const updated = await repos.stages.listStageDefinitions(true);
      return sendOk(c, { revision: nextRevision, stages: updated });
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.3 Hybrid Rubrics & Excel AI Compile ====================
  app.get('/rubrics', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      if (actor.platformRole !== 'BIZ_ADMIN' && !actor.isExpert) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或评审专家可查看评分体系目录');
      }
      const q = parseQuery(c, Query.listRubrics);
      const statusRaw = q.status.toUpperCase();
      const status =
        statusRaw === 'DRAFT' || statusRaw === 'PUBLISHED' || statusRaw === 'ARCHIVED'
          ? statusRaw
          : undefined;
      const keyword = q.keyword;
      const page = q.page;
      const pageSize = q.pageSize;

      const result = await repos.rubrics.listRubrics({
        status,
        keyword: keyword || undefined,
        page,
        pageSize,
      });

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

  app.get('/rubrics/:rubricId', requireAuth, async (c) => {
    try {
      const actor = c.get('currentUser')!;
      if (actor.platformRole !== 'BIZ_ADMIN' && !actor.isExpert) {
        throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员或评审专家可查看评分体系详情');
      }
      const rubric = await repos.rubrics.findRubricById(String(c.req.param('rubricId')));
      if (!rubric) {
        throw new DomainError('NOT_FOUND', '未找到评分体系');
      }
      return sendOk(c, rubric);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/rubrics/compile-excel', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const { file, buffer, fields: rawFields } = await readUploadedFile(c, 20 * 1024 * 1024);
      const fields = parseFormFields(rawFields, UploadFields.compileRubricExcel);
      if (!file || !buffer) {
        throw new DomainError('VALIDATION_ERROR', '请上传 .xlsx 评分表文件');
      }
      if (!file.name.toLowerCase().endsWith('.xlsx')) {
        throw new DomainError('VALIDATION_ERROR', '仅支持 .xlsx 格式的 Excel 评审表文件');
      }

      const extracted = await extractExcelForRubricCompile(buffer);
      const rubricId = crypto.randomUUID();
      const customName = fields.name?.trim() || file.name.replace(/\.xlsx$/i, '');
      const customCode =
        fields.code?.trim().toUpperCase() || `RUBRIC_XL_${Date.now().toString(36).toUpperCase()}`;
      const version = fields.version?.trim() || '1.0';

      const dup = await repos.rubrics.findRubricByCodeAndVersion(customCode, version);
      if (dup) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `评分体系编码 ${customCode} 的版本 ${version} 已存在`,
        );
      }

      const compiled = await compileExcelToRubric({
        repos,
        rubricId,
        traceId,
        actorId: actor.id,
        fileName: file.name,
        extracted,
        rubricName: customName,
      });

      const sourceMetaJson = {
        fileName: file.name,
        sheetNames: extracted.sheetNames,
        hasMergedCells: extracted.hasMergedCells,
        totalNotesCount: extracted.totalNotesCount,
        degraded: compiled.degraded,
        traceRecordId: compiled.traceRecordId,
        aiInferences: compiled.aiInferences,
        warnings: compiled.warnings,
      };

      await repos.runInTx(async (tx) => {
        await tx.rubrics.createRubricDraft({
          id: rubricId,
          code: customCode,
          name: customName,
          version,
          sourceType: 'EXCEL_AI_COMPILED',
          sourceMetaJson,
          schemaJson: compiled.schemaJson,
          sopMarkdown: compiled.sopMarkdown,
          createdBy: actor.id,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'RUBRIC_EXCEL_COMPILED',
          targetType: 'RUBRIC',
          targetId: rubricId,
          diffSnapshot: {
            code: customCode,
            fileName: file.name,
            degraded: compiled.degraded,
            itemCount: compiled.aiInferences.length,
          },
          clientIp: c.get('clientIp'),
        });
      });

      const created = await repos.rubrics.findRubricById(rubricId);
      return sendOk(c, {
        rubric: created!,
        aiInferences: compiled.aiInferences,
        warnings: compiled.warnings,
        degraded: compiled.degraded,
        traceRecordId: compiled.traceRecordId,
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/rubrics', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const { name, code, version, cloneFromId, schemaJson, sopMarkdown } = await parseJsonBody(
        c,
        Req.createRubric,
      );
      if (!name || typeof name !== 'string' || !name.trim()) {
        throw new DomainError('VALIDATION_ERROR', '评分体系名称不能为空');
      }

      const finalCode =
        typeof code === 'string' && code.trim()
          ? code.trim().toUpperCase()
          : `RUBRIC_${Date.now().toString(36).toUpperCase()}`;
      const finalVersion = typeof version === 'string' && version.trim() ? version.trim() : '1.0';

      const dup = await repos.rubrics.findRubricByCodeAndVersion(finalCode, finalVersion);
      if (dup) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `评分体系编码 ${finalCode} 的版本 ${finalVersion} 已存在`,
        );
      }

      let targetSchema = defaultHybridDraftSchema();
      let targetSop = defaultHybridSopMarkdown();
      let sourceType: 'MANUAL' | 'CLONE' = 'MANUAL';
      let sourceMetaJson: Record<string, unknown> = {};

      if (cloneFromId) {
        const src = await repos.rubrics.findRubricById(String(cloneFromId));
        if (!src) {
          throw new DomainError('NOT_FOUND', '未找到被克隆的来源评分体系');
        }
        targetSchema = structuredClone(src.schemaJson);
        targetSop = src.sopMarkdown;
        sourceType = 'CLONE';
        sourceMetaJson = {
          clonedFromId: src.id,
          clonedFromCode: src.code,
          clonedFromVersion: src.version,
        };
      } else if (schemaJson !== undefined) {
        const check = HybridRubricSchema.safeParse(schemaJson);
        if (!check.valid || !check.data) {
          throw new DomainError(
            'VALIDATION_ERROR',
            `评分体系结构校验失败：${check.errors.join('；')}`,
            400,
            check.errors,
          );
        }
        targetSchema = check.data;
        targetSop = typeof sopMarkdown === 'string' ? sopMarkdown : '';
      } else if (typeof sopMarkdown === 'string') {
        targetSop = sopMarkdown;
      }

      const id = crypto.randomUUID();
      await repos.runInTx(async (tx) => {
        await tx.rubrics.createRubricDraft({
          id,
          code: finalCode,
          name: name.trim(),
          version: finalVersion,
          sourceType,
          sourceMetaJson,
          schemaJson: targetSchema,
          sopMarkdown: targetSop,
          createdBy: actor.id,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'RUBRIC_CREATED',
          targetType: 'RUBRIC',
          targetId: id,
          diffSnapshot: { code: finalCode, version: finalVersion, sourceType },
          clientIp: c.get('clientIp'),
        });
      });

      const created = await repos.rubrics.findRubricById(id);
      return sendOk(c, created!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/rubrics/:rubricId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const actor = c.get('currentUser')!;
      const traceId = c.get('traceId');
      const rubricId = String(c.req.param('rubricId'));
      const existing = await repos.rubrics.findRubricById(rubricId);
      if (!existing) {
        throw new DomainError('NOT_FOUND', '未找到评分体系');
      }
      if (existing.status !== 'DRAFT') {
        throw new DomainError(
          'INVALID_STATE_TRANSITION',
          '已发布或已归档的评分体系不可原地修改，请克隆创建新草稿',
        );
      }

      const body = await parseJsonBody(c, Req.updateRubric);
      const expectedRevision = Number(body.revision ?? body.expectedRevision ?? existing.revision);
      const nextSchemaRaw = body.schemaJson ?? existing.schemaJson;
      const check = HybridRubricSchema.safeParse(nextSchemaRaw);
      if (!check.valid || !check.data) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `评分体系校验失败：${check.errors.join('；')}`,
          400,
          check.errors,
        );
      }

      const nextName =
        typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
      const nextSop =
        typeof body.sopMarkdown === 'string' ? body.sopMarkdown : existing.sopMarkdown;

      await repos.runInTx(async (tx) => {
        await tx.rubrics.updateRubricDraft(rubricId, expectedRevision, {
          name: nextName,
          schemaJson: check.data!,
          sopMarkdown: nextSop,
          sourceMetaJson: body.sourceMetaJson,
        });
        await tx.audit.recordAuditLog({
          traceId,
          actorId: actor.id,
          actorRole: actor.platformRole,
          action: 'RUBRIC_UPDATED',
          targetType: 'RUBRIC',
          targetId: rubricId,
          diffSnapshot: {
            revision: expectedRevision + 1,
            name: nextName,
            warnings: check.warnings,
          },
          clientIp: c.get('clientIp'),
        });
      });

      const updated = await repos.rubrics.findRubricById(rubricId);
      return sendOk(c, updated!);
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/rubrics/:rubricId/simulate',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const rubricId = String(c.req.param('rubricId'));
        const existing = await repos.rubrics.findRubricById(rubricId);
        if (!existing) {
          throw new DomainError('NOT_FOUND', '未找到评分体系');
        }

        const body = await parseJsonBody(c, Req.simulateRubric);
        const schemaRaw = body.schemaJson ?? existing.schemaJson;
        const check = HybridRubricSchema.safeParse(schemaRaw);
        if (!check.valid || !check.data) {
          throw new DomainError(
            'VALIDATION_ERROR',
            `试算失败，评分体系不合法：${check.errors.join('；')}`,
            400,
            check.errors,
          );
        }

        const results = simulateRubricVerdict(
          check.data,
          Array.isArray(body.sampleCases) ? body.sampleCases : undefined,
        );
        return sendOk(c, {
          warnings: check.warnings,
          results,
        });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/rubrics/:rubricId/copilot/chat',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const rubricId = String(c.req.param('rubricId'));
        const rubric = await repos.rubrics.findRubricById(rubricId);
        if (!rubric) {
          throw new DomainError('NOT_FOUND', '未找到评分体系');
        }

        const body = await parseJsonBody(c, Req.rubricCopilotChat);
        const message = String(body.message ?? '').trim();
        if (!message) {
          throw new DomainError('VALIDATION_ERROR', '对话指令不能为空');
        }

        const currentSchemaJson: HybridRubricSchemaDTO =
          body.currentSchemaJson ?? rubric.schemaJson;
        const currentSopMarkdown: string =
          typeof body.currentSopMarkdown === 'string'
            ? body.currentSopMarkdown
            : rubric.sopMarkdown;
        const historyMessages = Array.isArray(body.historyMessages)
          ? body.historyMessages.slice(-12)
          : [];
        const preSnapshot = {
          schemaJson: structuredClone(currentSchemaJson),
          sopMarkdown: currentSopMarkdown,
        };

        return streamSSE(c, async (stream) => {
          try {
            await stream.writeSSE({
              event: 'progress',
              data: JSON.stringify({ stage: 'ANALYZING', detail: '正在解析评分体系调整指令' }),
            });

            const res = await runHybridRubricCopilot({
              repos,
              rubricId,
              traceId,
              actorId: actor.id,
              message,
              historyMessages,
              currentSchemaJson,
              currentSopMarkdown,
              onStageProgress(stage, detail) {
                void stream.writeSSE({
                  event: 'progress',
                  data: JSON.stringify({ stage, detail }),
                });
              },
            });

            await stream.writeSSE({
              event: 'done',
              data: JSON.stringify({
                status: res.status,
                traceRecordId: res.traceRecordId,
                assistantMessage: res.assistantMessage,
                schemaJson: res.output?.schemaJson ?? currentSchemaJson,
                sopMarkdown: res.output?.sopMarkdown ?? currentSopMarkdown,
                preSnapshot,
                appliedTools: res.appliedTools,
                errors: res.errors,
              }),
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : '智能体执行失败';
            await stream.writeSSE({
              event: 'error',
              data: JSON.stringify({ message: msg }),
            });
          }
        });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/rubrics/:rubricId/publish',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const rubricId = String(c.req.param('rubricId'));
        const rubric = await repos.rubrics.findRubricById(rubricId);
        if (!rubric) {
          throw new DomainError('NOT_FOUND', '未找到评分体系');
        }

        assertCanPublishHybridRubric(rubric);

        await repos.runInTx(async (tx) => {
          await tx.rubrics.publishRubric(rubricId, actor.id);
          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'RUBRIC_PUBLISHED',
            targetType: 'RUBRIC',
            targetId: rubricId,
            diffSnapshot: {
              code: rubric.code,
              version: rubric.version,
              evaluationMode: rubric.schemaJson.verdictRule.evaluationMode,
            },
            clientIp: c.get('clientIp'),
          });
        });

        const published = await repos.rubrics.findRubricById(rubricId);
        return sendOk(c, published!);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/rubrics/:rubricId/archive',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const actor = c.get('currentUser')!;
        const traceId = c.get('traceId');
        const rubricId = String(c.req.param('rubricId'));
        const rubric = await repos.rubrics.findRubricById(rubricId);
        if (!rubric) {
          throw new DomainError('NOT_FOUND', '未找到评分体系');
        }

        await repos.runInTx(async (tx) => {
          await tx.rubrics.archiveRubric(rubricId);
          await tx.audit.recordAuditLog({
            traceId,
            actorId: actor.id,
            actorRole: actor.platformRole,
            action: 'RUBRIC_ARCHIVED',
            targetType: 'RUBRIC',
            targetId: rubricId,
            diffSnapshot: { code: rubric.code, version: rubric.version },
            clientIp: c.get('clientIp'),
          });
        });

        const archived = await repos.rubrics.findRubricById(rubricId);
        return sendOk(c, archived!);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );
}
