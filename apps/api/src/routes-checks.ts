/**
 * 检查类任务路由（DOC-02 §8.4、DOC-03 §3.9）：
 * - 模板与任务级评价项维护
 * - 检查任务列表、详情、开启轮次、记录结果、月报通报上传/下载、确认登记
 * - 单项目检查结果汇总（供客观数据录入参考区与项目详情使用）
 */
import type { Hono } from 'hono';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  confirmMonthlyRound,
  confirmProjectCheck,
  downloadRoundBulletin,
  getCheckDetail,
  listChecks,
  openCheckRound,
  recordCheckResult,
  uploadRoundBulletin,
} from '../../../packages/application/src/checks/checks.ts';
import {
  createTaskEvaluationItem,
  createTemplateEvaluationItem,
  deleteEvaluationItem,
  listTaskEvaluationItems,
  listTemplateEvaluationItems,
  updateEvaluationItem,
} from '../../../packages/application/src/checks/evaluation-items.ts';
import { getProjectCheckSummary } from '../../../packages/application/src/checks/summary.ts';
import { materialFileMaxBytes } from './body-limits.ts';
import type { AppEnv } from './http/context.ts';
import { parseJsonBody, parseQuery, pathId, pathText, readUploadedFile } from './http/request.ts';
import { sendError, sendOk } from './http/responses.ts';
import { authSessionMiddleware } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

export function registerCheckRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  // ---- 模板级评价项 ----
  app.get('/task-templates/:templateCode/evaluation-items', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await listTemplateEvaluationItems(useCaseContext(c, repos), {
          templateCode: pathText(c, 'templateCode'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/task-templates/:templateCode/evaluation-items', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createEvaluationItem);
      return sendOk(
        c,
        await createTemplateEvaluationItem(useCaseContext(c, repos), {
          templateCode: pathText(c, 'templateCode'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ---- 任务级评价项 ----
  app.get('/checks/:taskId/evaluation-items', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await listTaskEvaluationItems(useCaseContext(c, repos), { taskId: pathId(c, 'taskId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/checks/:taskId/evaluation-items', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.createEvaluationItem);
      return sendOk(
        c,
        await createTaskEvaluationItem(useCaseContext(c, repos), {
          taskId: pathId(c, 'taskId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.patch('/evaluation-items/:itemId', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.updateEvaluationItem);
      return sendOk(
        c,
        await updateEvaluationItem(useCaseContext(c, repos), {
          itemId: pathId(c, 'itemId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.delete('/evaluation-items/:itemId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await deleteEvaluationItem(useCaseContext(c, repos), { itemId: pathId(c, 'itemId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ---- 检查任务列表与详情 ----
  app.get('/checks', requireAuth, async (c) => {
    try {
      const q = parseQuery(c, Query.listChecks);
      return sendOk(
        c,
        await listChecks(useCaseContext(c, repos), {
          projectSetId: q.projectSetId || undefined,
          checkKind: q.checkKind || undefined,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/checks/:taskId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getCheckDetail(useCaseContext(c, repos), { taskId: pathId(c, 'taskId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ---- 轮次、记录、通报与确认 ----
  app.post('/checks/:taskId/rounds', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.openCheckRound);
      return sendOk(
        c,
        await openCheckRound(useCaseContext(c, repos), { taskId: pathId(c, 'taskId'), body }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.put('/check-records/:recordId', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.recordCheckResult);
      return sendOk(
        c,
        await recordCheckResult(useCaseContext(c, repos), {
          recordId: pathId(c, 'recordId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/check-rounds/:roundId/bulletin', requireAuth, async (c) => {
    try {
      const { file, buffer, fields } = await readUploadedFile(c, await materialFileMaxBytes(repos));
      const bulletinNote =
        typeof fields.bulletinNote === 'string' ? fields.bulletinNote : undefined;
      return sendOk(
        c,
        await uploadRoundBulletin(useCaseContext(c, repos), {
          roundId: pathId(c, 'roundId'),
          bulletinNote,
          file: file && buffer ? { name: file.name, content: buffer } : null,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/check-rounds/:roundId/bulletin/file', requireAuth, async (c) => {
    try {
      const { fileName, mimeType, content } = await downloadRoundBulletin(
        useCaseContext(c, repos),
        { roundId: pathId(c, 'roundId') },
      );
      return new Response(content as Uint8Array<ArrayBuffer>, {
        status: 200,
        headers: {
          'Content-Type': mimeType,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Content-Length': String(content.length),
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/check-rounds/:roundId/confirm', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.confirmMonthlyRound);
      return sendOk(
        c,
        await confirmMonthlyRound(useCaseContext(c, repos), {
          roundId: pathId(c, 'roundId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/checks/:taskId/projects/:projectId/confirm', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.confirmProjectCheck);
      return sendOk(
        c,
        await confirmProjectCheck(useCaseContext(c, repos), {
          taskId: pathId(c, 'taskId'),
          projectId: pathId(c, 'projectId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ---- 单项目检查结果汇总（客观数据参考） ----
  app.get('/projects/:projectId/checks/summary', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getProjectCheckSummary(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });
}
