import type { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { Query, Req } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  getDashboardOverview,
  getProjectDashboard,
} from '../../../packages/application/src/dashboard.ts';
import {
  getDashboardAnalyses,
  getDashboardAnalysisById,
  prepareDashboardAnalysis,
  runDashboardAnalysis,
} from '../../../packages/application/src/dashboard-analysis.ts';
import type { AppEnv } from './http/context.ts';
import { sendError, sendOk, reportStreamError } from './http/responses.ts';
import { parseJsonBody, parseQuery, pathId } from './http/request.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

/**
 * 结果看板（只读）。整体视图仅业务管理员可看；单项目视图对业务管理员与项目成员开放：
 * 已出分轮次给汇总与不署名明细，打分中的轮次只给已提交专家的不署名明细（同组专家不可看）。
 * 看板不提供按专家统计的打分，也没有期限与提醒字段。
 * AI 增强分析仅业务管理员可用：手动生成，进度用 SSE 推送，成功的结果全部保存。
 */
export function registerDashboardRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/dashboard/overview', requireAuth, requireCapability('DASHBOARD_VIEW'), async (c) => {
    try {
      const query = parseQuery(c, Query.dashboardOverview);
      return sendOk(c, await getDashboardOverview(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/dashboard/projects/:projectId', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await getProjectDashboard(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  // ==================== 看板 AI 增强分析 ====================
  app.get('/dashboard/analyses', requireAuth, requireCapability('DASHBOARD_ANALYZE'), async (c) => {
    try {
      const query = parseQuery(c, Query.dashboardAnalyses);
      return sendOk(c, await getDashboardAnalyses(useCaseContext(c, repos), { query }));
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get(
    '/dashboard/analyses/:analysisId',
    requireAuth,
    requireCapability('DASHBOARD_ANALYZE'),
    async (c) => {
      try {
        return sendOk(
          c,
          await getDashboardAnalysisById(useCaseContext(c, repos), {
            analysisId: pathId(c, 'analysisId'),
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/dashboard/analyses',
    requireAuth,
    requireCapability('DASHBOARD_ANALYZE'),
    async (c) => {
      try {
        const body = await parseJsonBody(c, Req.dashboardAnalysisRun);
        const ctx = useCaseContext(c, repos);
        // 权限、范围与模型检查在推送开始前完成，错误按普通接口返回
        const prepared = await prepareDashboardAnalysis(ctx, { body });
        return streamSSE(c, async (stream) => {
          try {
            await stream.writeSSE({
              event: 'progress',
              data: JSON.stringify({
                stage: 'PREPARING',
                detail: `正在分析：${prepared.resolved.scopeLabel}`,
              }),
            });
            const analysis = await runDashboardAnalysis(ctx, prepared, (stage, detail) => {
              void stream.writeSSE({ event: 'progress', data: JSON.stringify({ stage, detail }) });
            });
            await stream.writeSSE({ event: 'done', data: JSON.stringify({ analysis }) });
          } catch (err) {
            const msg = reportStreamError(c, err, '分析未能生成');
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
