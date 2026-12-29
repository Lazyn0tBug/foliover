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
  confirmInitialBaseline,
  createRubric,
  saveBaselineAsRubric,
  deleteRubric,
  getRubric,
  getRubricBaseline,
  listRubrics,
  listSelectableBaselines,
  simulateRubric,
  updateInitialBaseline,
} from '../../../packages/application/src/rubrics.ts';
import {
  assertReviewRubricImportable,
  startInitialBaselineCopilotJob,
  startReviewRubricCopilotJob,
  startRubricExcelImportJob,
} from '../../../packages/application/src/review-rubric-import.ts';
import {
  confirmReviewRubric,
  getReviewRubric,
  updateReviewRubric,
} from '../../../packages/application/src/review-rubric.ts';
import { listStages } from '../../../packages/application/src/stages.ts';

export function registerStagesAndRubricsRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  // ==================== 3.2 五个环节（固定） ====================
  app.get('/stages', requireAuth, async (c) => {
    try {
      return sendOk(c, await listStages(useCaseContext(c, repos)));
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 3.3 评分模型与基线 ====================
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

  /** 评审可选用的基线；须注册在 /rubric-baselines/:baselineId 之前。 */
  app.get(
    '/rubric-baselines/selectable',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        const query = parseQuery(c, Query.listSelectableBaselines);
        return sendOk(c, await listSelectableBaselines(useCaseContext(c, repos), { query }));
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/rubric-baselines/:baselineId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getRubricBaseline(useCaseContext(c, repos), {
          baselineId: pathId(c, 'baselineId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post(
    '/rubric-baselines/:baselineId/simulate',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.simulateRubric);
        return sendOk(
          c,
          await simulateRubric(useCaseContext(c, repos), {
            baselineId: pathId(c, 'baselineId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /** 把已开评评审的基线（已冻结）存为新的评分模型，记为已确认。 */
  app.post(
    '/rubric-baselines/:baselineId/save-as-rubric',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.saveBaselineAsRubric);
        return sendOk(
          c,
          await saveBaselineAsRubric(useCaseContext(c, repos), {
            baselineId: pathId(c, 'baselineId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /** 手工新建评分模型（连同未确认的初始基线）。 */
  app.post('/rubrics', requireAuth, requireCapability('RUBRIC_MANAGE'), async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createRubric);
      return sendOk(c, await createRubric(useCaseContext(c, repos), { body }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  /** 在评分模型页从 Excel 导入：长任务，结果是新的评分模型与初始基线，不涉及评审。 */
  app.post(
    '/rubrics/import-excel',
    requireAuth,
    requireCapability('RUBRIC_COMPILE_EXCEL'),
    async (c) => {
      try {
        const ctx = useCaseContext(c, repos);
        const { file, buffer, fields } = await readUploadedFile(c, await uploadFileMaxBytes(repos));
        const { name } = parseFormFields(fields, UploadFields.importReviewRubricExcel);
        const job = await startRubricExcelImportJob(ctx, {
          file: file && buffer ? { name: file.name, content: buffer } : null,
          name,
        });
        return sendOk(c, { job });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.put(
    '/rubrics/:rubricId/initial-baseline',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.updateInitialBaseline);
        return sendOk(
          c,
          await updateInitialBaseline(useCaseContext(c, repos), {
            rubricId: pathId(c, 'rubricId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/rubrics/:rubricId/initial-baseline/confirm',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.confirmRubricBaseline);
        return sendOk(
          c,
          await confirmInitialBaseline(useCaseContext(c, repos), {
            rubricId: pathId(c, 'rubricId'),
            body,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /** 对话调整初始基线：长任务，结果只作为建议（附 baseRevision），页面采纳后经 PUT 保存。 */
  app.post(
    '/rubrics/:rubricId/copilot/chat',
    requireAuth,
    requireCapability('RUBRIC_MANAGE'),
    async (c) => {
      try {
        const job = await startInitialBaselineCopilotJob(useCaseContext(c, repos), {
          rubricId: pathId(c, 'rubricId'),
          readBody: () => parseJsonBody(c, Req.rubricCopilotChat),
        });
        return sendOk(c, { job });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  /** 删除没有评审基线、也未绑定评审的评分模型（连同初始基线）。 */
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

  // ==================== 3.6 评审的评审基线：修改、导入、AI 调整、确认 ====================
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
        const body = await parseJsonBody(c, Req.confirmRubricBaseline);
        return sendOk(
          c,
          await confirmReviewRubric(useCaseContext(c, repos), {
            reviewId: pathId(c, 'reviewId'),
            body,
          }),
        );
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
        const job = await startRubricExcelImportJob(ctx, {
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
   * AI 调整：权限与指令检查通过后发起长任务，立即返回任务（{ job }）。
   * 结果只作为建议存在任务里（附 baseRevision，不写入）；页面轮询取回后由用户采纳，再经 PUT 保存。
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
