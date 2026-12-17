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
  parseFormFields,
  parseJsonBody,
  parseQuery,
  pathId,
  readUploadedFile,
  requirePlatformRole,
  sendError,
  sendOk,
  useCaseContext,
  reportStreamError,
} from './middleware.ts';
import { uploadFileMaxBytes } from './body-limits.ts';
import {
  deleteRubric,
  getRubric,
  listRubrics,
  simulateRubric,
} from '../../../packages/application/src/rubrics.ts';
import {
  assertReviewRubricImportable,
  confirmReviewRubric,
  getReviewRubric,
  importReviewRubric,
  loadWritableReviewRubric,
  releaseRubricEditLock,
  reviewRubricFormulaErrors,
  takeRubricEditLock,
  updateReviewRubric,
} from '../../../packages/application/src/review-rubric.ts';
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

  // ==================== 3.3 评分模型（v7.3：只读、试算、删除） ====================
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
        await getRubric(useCaseContext(c, repos), { rubricId: pathId(c, 'rubricId') }),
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
            rubricId: pathId(c, 'rubricId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /** 只提供接口，暂无界面：没有任何引用的版本才能删除。 */
  app.delete('/rubrics/:rubricId', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      return sendOk(
        c,
        await deleteRubric(useCaseContext(c, repos), { rubricId: pathId(c, 'rubricId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.4 评审里的评分模型：修改、导入、AI 调整、确认 ====================
  app.get('/reviews/:reviewId/rubric', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      return sendOk(
        c,
        await getReviewRubric(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/reviews/:reviewId/rubric', requireAuth, requirePlatformRole('BIZ_ADMIN'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateReviewRubric);
      return sendOk(
        c,
        await updateReviewRubric(useCaseContext(c, repos), {
          reviewId: pathId(c, 'reviewId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/reviews/:reviewId/rubric/confirm',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        return sendOk(
          c,
          await confirmReviewRubric(useCaseContext(c, repos), {
            reviewId: pathId(c, 'reviewId'),
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /** v7.4：打开评分模型时取锁或续期；他人持锁时返回只读视图与持有人。 */
  app.post(
    '/reviews/:reviewId/rubric/lock',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        return sendOk(
          c,
          await takeRubricEditLock(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /** v7.4：离开页面时释放本人持有的锁；不持有时直接成功（204）。 */
  app.delete(
    '/reviews/:reviewId/rubric/lock',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        await releaseRubricEditLock(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') });
        return c.body(null, 204);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/reviews/:reviewId/rubric/import-excel',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const ctx = useCaseContext(c, repos);
        const reviewId = pathId(c, 'reviewId');
        // 先检查评审可改，避免白白调用 AI。
        await assertReviewRubricImportable(ctx, { reviewId });

        const {
          file,
          buffer,
          fields: rawFields,
        } = await readUploadedFile(c, await uploadFileMaxBytes(repos));
        const fields = parseFormFields(rawFields, UploadFields.importReviewRubricExcel);
        if (!file || !buffer) {
          throw new DomainError('VALIDATION_ERROR', '请上传 .xlsx 评分表文件');
        }
        if (!file.name.toLowerCase().endsWith('.xlsx')) {
          throw new DomainError('VALIDATION_ERROR', '仅支持 .xlsx 格式的 Excel 评分表文件');
        }

        const extracted = await extractExcelForRubricCompile(buffer);
        const rubricId = crypto.randomUUID();
        const name = fields.name?.trim() || file.name.replace(/\.xlsx$/i, '');
        const compiled = await compileExcelToRubric({
          repos,
          rubricId,
          traceId: ctx.traceId,
          actorId: ctx.actor.id,
          fileName: file.name,
          extracted,
          rubricName: name,
        });

        const imported = await importReviewRubric(ctx, {
          reviewId,
          rubricId,
          name,
          schemaJson: compiled.schemaJson,
          sopMarkdown: compiled.sopMarkdown,
          sourceMetaJson: {
            fileName: file.name,
            sheetNames: extracted.sheetNames,
            hasMergedCells: extracted.hasMergedCells,
            totalNotesCount: extracted.totalNotesCount,
            degraded: compiled.degraded,
            traceRecordId: compiled.traceRecordId,
            aiInferences: compiled.aiInferences,
            warnings: compiled.warnings,
          },
        });
        return sendOk(c, {
          rubric: imported.rubric,
          aiInferences: compiled.aiInferences,
          warnings: [...compiled.warnings, ...imported.warnings],
          degraded: compiled.degraded,
          traceRecordId: compiled.traceRecordId,
          formulaErrors: imported.formulaErrors,
        });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /** AI 调整：只返回建议（不写入）；页面采纳后经 PUT 保存。 */
  app.post(
    '/reviews/:reviewId/rubric/copilot/chat',
    requireAuth,
    requirePlatformRole('BIZ_ADMIN'),
    async (c) => {
      try {
        const ctx = useCaseContext(c, repos);
        const { rubric } = await loadWritableReviewRubric(ctx, {
          reviewId: pathId(c, 'reviewId'),
        });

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
              data: JSON.stringify({ stage: 'ANALYZING', detail: '正在解析评分模型调整指令' }),
            });

            const res = await runHybridRubricCopilot({
              repos,
              rubricId: rubric.id,
              traceId: ctx.traceId,
              actorId: ctx.actor.id,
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

            const schemaJson = res.output?.schemaJson ?? currentSchemaJson;
            await stream.writeSSE({
              event: 'done',
              data: JSON.stringify({
                status: res.status,
                traceRecordId: res.traceRecordId,
                assistantMessage: res.assistantMessage,
                schemaJson,
                sopMarkdown: res.output?.sopMarkdown ?? currentSopMarkdown,
                formulaErrors: reviewRubricFormulaErrors(schemaJson),
                preSnapshot,
                appliedTools: res.appliedTools,
                errors: res.errors,
              }),
            });
          } catch (err) {
            const msg = reportStreamError(c, err, '智能体执行失败');
            await stream.writeSSE({
              event: 'error',
              data: JSON.stringify({ message: msg, traceId: c.get('traceId') }),
            });
          }
        });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );
}
