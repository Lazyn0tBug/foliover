import type { Hono } from 'hono';
import { Query, Req, UploadFields } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk } from './http/responses.ts';
import {
  parseFormFields,
  parseJsonBody,
  parseQuery,
  pathId,
  readUploadedFile,
} from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';
import { uploadFileMaxBytes } from './body-limits.ts';
import {
  deleteRubric,
  getRubric,
  listRubrics,
  simulateRubric,
} from '../../../packages/application/src/rubrics.ts';
import {
  assertReviewRubricImportable,
  startReviewRubricCopilotJob,
  startReviewRubricExcelImportJob,
} from '../../../packages/application/src/review-rubric-import.ts';
import {
  confirmReviewRubric,
  getReviewRubric,
  releaseRubricEditLock,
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

  app.put('/stages', requireAuth, requireCapability('STAGE_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.replaceStages);
      return sendOk(c, await replaceStages(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.3 评分模型（只读、试算、删除） ====================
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
    requireCapability('RUBRIC_MANAGE'),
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
  app.delete('/rubrics/:rubricId', requireAuth, requireCapability('RUBRIC_MANAGE'), async (c) => {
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
  app.get(
    '/reviews/:reviewId/rubric',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        return sendOk(
          c,
          await getReviewRubric(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.put(
    '/reviews/:reviewId/rubric',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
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
    },
  );

  app.post(
    '/reviews/:reviewId/rubric/confirm',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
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

  /** 打开评分模型时取锁或续期；他人持锁时返回只读视图与持有人。 */
  app.post(
    '/reviews/:reviewId/rubric/lock',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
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

  /** 离开页面时释放本人持有的锁；不持有时直接成功（204）。 */
  app.delete(
    '/reviews/:reviewId/rubric/lock',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        await releaseRubricEditLock(useCaseContext(c, repos), { reviewId: pathId(c, 'reviewId') });
        return c.body(null, 204);
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /**
   * 从 Excel 导入：校验通过后发起长任务，立即返回任务（{ job }）；解析、AI 编译与写入在后台完成，
   * 页面用 GET /jobs/:jobId 轮询结果。断线或刷新不影响导入结果。
   */
  app.post(
    '/reviews/:reviewId/rubric/import-excel',
    requireAuth,
    requireCapability('RUBRIC_COMPILE_EXCEL'),
    async (c) => {
      try {
        const ctx = useCaseContext(c, repos);
        const reviewId = pathId(c, 'reviewId');
        // 读取上传内容之前先确认评审可改，免得白读文件。
        await assertReviewRubricImportable(ctx, { reviewId });

        const { file, buffer, fields } = await readUploadedFile(c, await uploadFileMaxBytes(repos));
        const { name } = parseFormFields(fields, UploadFields.importReviewRubricExcel);
        const job = await startReviewRubricExcelImportJob(ctx, {
          reviewId,
          file: file && buffer ? { name: file.name, content: buffer } : null,
          name,
        });
        return sendOk(c, { job });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /**
   * AI 调整：权限、锁与指令检查通过后发起长任务，立即返回任务（{ job }）。
   * 结果只作为建议存在任务里（不写入评分模型）；页面轮询取回后由用户采纳，再经 PUT 保存。
   */
  app.post(
    '/reviews/:reviewId/rubric/copilot/chat',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        const ctx = useCaseContext(c, repos);
        const job = await startReviewRubricCopilotJob(ctx, {
          reviewId: pathId(c, 'reviewId'),
          readBody: () => parseJsonBody(c, Req.rubricCopilotChat),
        });
        return sendOk(c, { job });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );
}
