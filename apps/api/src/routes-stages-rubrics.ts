import crypto from 'node:crypto';
import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  compileExcelToRubric,
  runHybridRubricCopilot,
} from '../../../packages/agent-harness/src/rubric-copilot.ts';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import { Query, Req, UploadFields } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { extractExcelForRubricCompile } from '../../../packages/infrastructure/src/doc-extract.ts';
import type { HybridRubricSchemaDTO } from '../../../packages/rubric-core/src/index.ts';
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
  useCaseContext,
} from './middleware.ts';
import {
  archiveRubric,
  createRubric,
  getRubric,
  listRubrics,
  publishRubric,
  simulateRubric,
  updateRubric,
} from '../../../packages/application/src/rubrics.ts';
import { listStages, replaceStages } from '../../../packages/application/src/stages.ts';

export function registerStagesAndRubricsRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  // ==================== 3.2 Ordered Stage Catalog ====================
  app.get('/stages', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.includeInactive);
      return sendOk(c, await listStages(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/stages', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.replaceStages);
      return sendOk(c, await replaceStages(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.3 Hybrid Rubrics & Excel AI Compile ====================
  app.get('/rubrics', requireAuth, async (c) => {
    try {
      const query = parseQuery(c, Query.listRubrics);
      return sendOk(c, await listRubrics(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/rubrics/:rubricId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getRubric(useCaseContext(c, repos), { rubricId: c.req.param('rubricId') }),
      );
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
      const body = await parseJsonBody(c, Req.createRubric);
      return sendOk(c, await createRubric(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/rubrics/:rubricId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateRubric);
      return sendOk(
        c,
        await updateRubric(useCaseContext(c, repos), { rubricId: c.req.param('rubricId'), body }),
      );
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
        const body = await parseJsonBody(c, Req.simulateRubric);
        return sendOk(
          c,
          await simulateRubric(useCaseContext(c, repos), {
            rubricId: c.req.param('rubricId'),
            body,
          }),
        );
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
        return sendOk(
          c,
          await publishRubric(useCaseContext(c, repos), { rubricId: c.req.param('rubricId') }),
        );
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
        return sendOk(
          c,
          await archiveRubric(useCaseContext(c, repos), { rubricId: c.req.param('rubricId') }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );
}
