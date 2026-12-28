/**
 * 结果看板 AI 增强分析（用例层）。
 * 业务管理员按当前看板范围（整体视图的筛选，或单个项目）手动生成分析；模型通过只读数据源
 * 按需读取底层数据：项目属性、评审与评分规则结构、各轮结果与逐项汇总、专家逐项填报（不署名）、材料清单。
 * 只读已出分的轮次，打分中的轮次只给人数；不给专家姓名、id 与部门。
 * 每次成功生成的分析都保存，带生成时底层数据的指纹，之后数据有变动时提示可以重新生成。
 */
import crypto from 'node:crypto';
import {
  type DashboardAnalysisRecord,
  type DashboardAnalysisScope,
  dashboardAnalysisScopeKey,
} from '../../domain/src/review/dashboard-analysis.ts';
import {
  type DashboardItemRow,
  summarizeDashboardItems,
} from '../../domain/src/review/dashboard.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { QueryInput, ReqBody, UseCaseContext } from './context.ts';
import { getDashboardOverview } from './dashboard.ts';
import { startLongJob } from './long-jobs.ts';
import { assertCan } from '../../domain/src/common/permissions.ts';
import {
  type ResolvedScope,
  UUID_RE,
  buildDashboardAnalysisDataSource,
} from './dashboard-analysis-data.ts';

const HISTORY_LIMIT = 10;

function assertBizAdmin(ctx: UseCaseContext): void {
  assertCan(ctx.actor, 'DASHBOARD_ANALYZE', '仅业务管理员可使用看板 AI 分析');
}

async function resolveScope(
  ctx: UseCaseContext,
  input: DashboardAnalysisScope,
): Promise<ResolvedScope> {
  const { repos } = ctx;
  if (input.type === 'PROJECT') {
    const projectId = String(input.projectId);
    if (!UUID_RE.test(projectId)) throw new DomainError('NOT_FOUND', '项目不存在');
    const project = await repos.projects.findProjectById(projectId);
    if (!project) throw new DomainError('NOT_FOUND', '项目不存在');
    const rows = (await repos.dashboard.listDashboardItems({})).filter(
      (r) => r.projectId === projectId,
    );
    const scope: DashboardAnalysisScope = { type: 'PROJECT', projectId };
    return {
      scope,
      scopeKey: dashboardAnalysisScopeKey(scope),
      scopeLabel: `项目 ${project.projectCode}（${project.name}）`,
      rows,
      overview: null,
    };
  }

  // 整体视图：沿用看板的筛选校验（无效或不存在的筛选返回 404）
  const overview = await getDashboardOverview(ctx, {
    query: {
      projectSetId: input.projectSetId ?? '',
      stageCode: input.stageCode ?? '',
      reviewId: input.reviewId ?? '',
    },
  });
  const { projectSetId, stageCode, reviewId } = overview.filters;
  const scope: DashboardAnalysisScope = { type: 'OVERVIEW', projectSetId, stageCode, reviewId };
  const rows = await repos.dashboard.listDashboardItems({
    projectSetId: projectSetId ?? undefined,
    stageCode: stageCode ?? undefined,
    reviewId: reviewId ?? undefined,
  });
  const labels: string[] = [];
  if (projectSetId) {
    const b = overview.byProjectSet.find((x) => x.projectSetId === projectSetId);
    labels.push(`项目集 ${b?.projectSetName ?? projectSetId}`);
  }
  if (stageCode) {
    const s = overview.byStage.find((x) => x.stageCode === stageCode);
    labels.push(`研发阶段 ${s?.stageName ?? stageCode}`);
  }
  if (reviewId) {
    const r = overview.byReview.find((x) => x.reviewId === reviewId);
    labels.push(`评审 ${r?.reviewCode ?? ''} ${r?.title ?? reviewId}`.trim());
  }
  return {
    scope,
    scopeKey: dashboardAnalysisScopeKey(scope),
    scopeLabel: labels.length > 0 ? `整体视图（${labels.join('；')}）` : '整体视图（全部评审项）',
    rows,
    overview,
  };
}

/** 底层数据指纹：评审项的状态、轮次数、当前执行节点与打分人数任一变动，指纹即不同。 */
export function dashboardDataFingerprint(rows: DashboardItemRow[]): string {
  const parts = [...rows]
    .sort((a, b) => a.activityId.localeCompare(b.activityId))
    .map((r) => [
      r.activityId,
      r.status,
      r.roundCount,
      r.currentExecutionId ?? '',
      r.scoringAssigned,
      r.scoringSubmitted,
    ]);
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function present(record: DashboardAnalysisRecord) {
  return {
    id: record.id,
    scopeType: record.scopeType,
    scope: record.scope,
    scopeLabel: String(record.inputSnapshot.scopeLabel ?? ''),
    output: record.output,
    modelName: record.modelName,
    toolsUsed: Array.isArray(record.inputSnapshot.toolsUsed) ? record.inputSnapshot.toolsUsed : [],
    createdAt: record.createdAt,
  };
}

/** 按范围打开只读数据源（权限与范围检查同生成分析）。供测试与排查使用，不经模型。 */
export async function openDashboardAnalysisDataSource(
  ctx: UseCaseContext,
  scope: DashboardAnalysisScope,
) {
  assertBizAdmin(ctx);
  const resolved = await resolveScope(ctx, scope);
  const { dataSource, allowedRefs } = buildDashboardAnalysisDataSource(ctx, resolved);
  return { scopeLabel: resolved.scopeLabel, dataSource, allowedRefs: await allowedRefs() };
}

function scopeFromQuery(query: QueryInput<'dashboardAnalyses'>): DashboardAnalysisScope {
  if (query.scope === 'PROJECT') {
    if (!query.projectId) throw new DomainError('VALIDATION_ERROR', '单项目分析需要 projectId');
    return { type: 'PROJECT', projectId: query.projectId };
  }
  return {
    type: 'OVERVIEW',
    projectSetId: query.projectSetId || null,
    stageCode: query.stageCode || null,
    reviewId: query.reviewId || null,
  };
}

async function hasActiveModel(ctx: UseCaseContext): Promise<boolean> {
  return (await ctx.repos.models.listModels()).some((m) => m.isActive);
}

/** 某个范围的最新分析、历史列表、是否有可用模型，以及数据是否已在分析之后变动。 */
export async function getDashboardAnalyses(
  ctx: UseCaseContext,
  input: { query: QueryInput<'dashboardAnalyses'> },
) {
  assertBizAdmin(ctx);
  const resolved = await resolveScope(ctx, scopeFromQuery(input.query));
  const [heads, modelAvailable] = await Promise.all([
    ctx.repos.dashboardAnalyses.listAnalysisHeads(resolved.scopeKey, HISTORY_LIMIT),
    hasActiveModel(ctx),
  ]);
  // 历史只列条目；输入快照与输出全文只读最新一次。
  const latest = heads[0]
    ? await ctx.repos.dashboardAnalyses.findAnalysisById(heads[0].id)
    : undefined;
  return {
    scope: resolved.scope,
    scopeLabel: resolved.scopeLabel,
    /** 范围键：页面据此找回本范围进行中或刚结束的分析任务。 */
    scopeKey: resolved.scopeKey,
    modelAvailable,
    latest: latest ? present(latest) : null,
    stale: latest ? latest.dataFingerprint !== dashboardDataFingerprint(resolved.rows) : null,
    history: heads.map((r) => ({ id: r.id, createdAt: r.createdAt, modelName: r.modelName })),
  };
}

export async function getDashboardAnalysisById(ctx: UseCaseContext, input: { analysisId: string }) {
  assertBizAdmin(ctx);
  const id = String(input.analysisId);
  const record = UUID_RE.test(id)
    ? await ctx.repos.dashboardAnalyses.findAnalysisById(id)
    : undefined;
  if (!record) throw new DomainError('NOT_FOUND', '分析记录不存在');
  return present(record);
}

/** 生成前的检查（权限、范围、模型）在发起任务之前完成，错误按普通接口返回。 */
export async function prepareDashboardAnalysis(
  ctx: UseCaseContext,
  input: { body: ReqBody<'dashboardAnalysisRun'> },
) {
  assertBizAdmin(ctx);
  const resolved = await resolveScope(ctx, input.body.scope as DashboardAnalysisScope);
  if (!(await hasActiveModel(ctx))) {
    throw new DomainError(
      'MODEL_GATEWAY_ERROR',
      '尚未启用任何模型，请联系系统管理员在「模型」中启用后再生成分析',
      409,
    );
  }
  return { resolved, fingerprint: dashboardDataFingerprint(resolved.rows) };
}

export async function runDashboardAnalysis(
  ctx: UseCaseContext,
  prepared: Awaited<ReturnType<typeof prepareDashboardAnalysis>>,
  onStageProgress?: (stage: string, detail?: string) => void,
) {
  const { resolved, fingerprint } = prepared;
  const { dataSource, allowedRefs } = buildDashboardAnalysisDataSource(ctx, resolved);
  const res = await ctx.services.runDashboardAnalysis({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    scopeType: resolved.scope.type,
    scopeLabel: resolved.scopeLabel,
    dataSource,
    allowedRefs: await allowedRefs(),
    onStageProgress,
  });
  if (res.status !== 'SUCCEEDED' || !res.output) {
    throw new DomainError(
      'MODEL_GATEWAY_ERROR',
      `分析未能生成：${res.errors[0] ?? '模型没有给出合格的结果'}`,
    );
  }
  const id = crypto.randomUUID();
  await ctx.repos.dashboardAnalyses.createAnalysis({
    id,
    scopeType: resolved.scope.type,
    scopeKey: resolved.scopeKey,
    scope: resolved.scope,
    dataFingerprint: fingerprint,
    inputSnapshot: {
      scopeLabel: resolved.scopeLabel,
      totals: summarizeDashboardItems(resolved.rows),
      toolsUsed: res.toolsUsed,
    },
    output: res.output,
    modelName: res.modelName,
    traceRecordId: res.traceRecordId,
    createdBy: ctx.actor.id,
  });
  const saved = await ctx.repos.dashboardAnalyses.findAnalysisById(id);
  if (!saved) throw new DomainError('NOT_FOUND', '分析记录保存失败');
  return present(saved);
}

/**
 * 发起看板分析长任务：检查在请求里同步完成（错误按普通接口返回），之后在后台生成并保存，
 * 任务结果是保存好的分析（与 getDashboardAnalysisById 的返回相同）。
 * 同一范围同时只能有一个分析在生成；断线或刷新后页面按范围键找回任务。
 */
export async function startDashboardAnalysisJob(
  ctx: UseCaseContext,
  input: { body: ReqBody<'dashboardAnalysisRun'> },
) {
  const prepared = await prepareDashboardAnalysis(ctx, input);
  return startLongJob(ctx, {
    kind: 'DASHBOARD_ANALYSIS',
    targetId: prepared.resolved.scopeKey,
    initialProgress: { stage: 'PREPARING', detail: `正在分析：${prepared.resolved.scopeLabel}` },
    run: (report) => runDashboardAnalysis(ctx, prepared, report),
  });
}
