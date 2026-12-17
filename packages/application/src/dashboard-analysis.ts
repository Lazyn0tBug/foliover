/**
 * v6 P4.6：结果看板 AI 增强分析（用例层）。
 * 业务管理员按当前看板范围（整体视图的筛选，或单个项目）手动生成分析；模型通过只读数据源
 * 按需读取底层数据：项目属性、评审与评分规则结构、各轮结果与逐项汇总、专家逐项填报（不署名）、材料清单。
 * 只读已出分的轮次，打分中的轮次只给人数；不给专家姓名、id 与部门。
 * 每次成功生成的分析都保存，带生成时底层数据的指纹，之后数据有变动时提示可以重新生成。
 */
import crypto from 'node:crypto';
import {
  type DashboardAnalysisDataSource,
  type DashboardAnalysisRecord,
  type DashboardAnalysisScope,
  dashboardAnalysisScopeKey,
} from '../../domain/src/activities/review/dashboard-analysis.ts';
import {
  type DashboardItemRow,
  summarizeDashboardItems,
} from '../../domain/src/activities/review/dashboard.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import { sortActivitiesByStageAndOrder } from '../../domain/src/skeleton/actions.ts';
import { isOverallScore } from '../../domain/src/activities/review/types.ts';
import {
  describeItemRule,
  itemSource,
  itemType,
  sumExpertScore,
} from '../../rubric-core/src/index.ts';
import type { QueryInput, ReqBody, UseCaseContext } from './context.ts';
import { getDashboardOverview } from './dashboard.ts';
import { loadProjectProgress } from './projects.ts';
import { assertCan } from '../../domain/src/common/permissions.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 一次分析里列出的项目上限；更多时告诉模型列表已截断。 */
const MAX_LISTED_PROJECTS = 200;
const HISTORY_LIMIT = 10;

function assertBizAdmin(ctx: UseCaseContext): void {
  assertCan(ctx.actor, 'DASHBOARD_ANALYZE', '仅业务管理员可使用看板 AI 分析');
}

interface ResolvedScope {
  scope: DashboardAnalysisScope;
  scopeKey: string;
  scopeLabel: string;
  rows: DashboardItemRow[];
  /** 整体视图的看板统计（单项目为 null）。 */
  overview: Awaited<ReturnType<typeof getDashboardOverview>> | null;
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
      batchId: input.batchId ?? '',
      stageCode: input.stageCode ?? '',
      reviewId: input.reviewId ?? '',
    },
  });
  const { batchId, stageCode, reviewId } = overview.filters;
  const scope: DashboardAnalysisScope = { type: 'OVERVIEW', batchId, stageCode, reviewId };
  const rows = await repos.dashboard.listDashboardItems({
    batchId: batchId ?? undefined,
    stageCode: stageCode ?? undefined,
    reviewId: reviewId ?? undefined,
  });
  const labels: string[] = [];
  if (batchId) {
    const b = overview.byBatch.find((x) => x.batchId === batchId);
    labels.push(`批次 ${b?.batchName ?? batchId}`);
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

/**
 * 按范围装配只读数据源。只含范围内的评审项；轮次只给已出分的明细，打分中的只给人数，
 * 已废止的只给原因；专家只用编号，不给姓名、id 与部门。
 */
export function buildDashboardAnalysisDataSource(
  ctx: UseCaseContext,
  resolved: ResolvedScope,
): { dataSource: DashboardAnalysisDataSource; allowedRefs: () => Promise<string[]> } {
  const { repos } = ctx;
  const rowsByActivity = new Map(resolved.rows.map((r) => [r.activityId, r]));
  const projectIds = [...new Set(resolved.rows.map((r) => r.projectId))];
  if (resolved.scope.type === 'PROJECT' && !projectIds.includes(resolved.scope.projectId)) {
    projectIds.push(resolved.scope.projectId);
  }
  const projectIdSet = new Set(projectIds);

  let shared: Promise<{
    reviews: Map<string, Awaited<ReturnType<typeof repos.reviews.listReviews>>[number]>;
    stageNames: Map<string, string>;
    batchNames: Map<string, string>;
    deptNames: Map<string, string>;
    industryNames: Map<string, string>;
    projects: Map<string, Awaited<ReturnType<typeof repos.projects.listProjects>>[number]>;
    progressOf: (projectId: string) => { label: string };
  }> | null = null;
  const loadShared = () => {
    shared ??= (async () => {
      const [reviews, stages, batches, depts, industries, projects, progressOf] = await Promise.all(
        [
          repos.reviews.listReviews({}),
          repos.stages.listStageDefinitions(true),
          repos.batches.listBatches(),
          repos.systemConfig.listDicts('DEPT', true),
          repos.systemConfig.listDicts('INDUSTRY', true),
          repos.projects.listProjects(),
          loadProjectProgress(repos, projectIds),
        ],
      );
      return {
        reviews: new Map(reviews.map((r) => [r.id, r])),
        stageNames: new Map(stages.map((s) => [s.stageCode, s.name])),
        batchNames: new Map(batches.map((b) => [b.id, b.name])),
        deptNames: new Map(depts.map((d) => [d.code, d.label])),
        industryNames: new Map(industries.map((d) => [d.code, d.label])),
        projects: new Map(
          projects.filter((p) => projectIdSet.has(p.project.id)).map((p) => [p.project.id, p]),
        ),
        progressOf,
      };
    })();
    return shared;
  };

  const projectBasics = async (projectId: string) => {
    const s = await loadShared();
    const item = s.projects.get(projectId);
    const project = item?.project ?? (await repos.projects.findProjectById(projectId));
    if (!project) return null;
    return {
      projectCode: project.projectCode,
      name: project.name,
      dept: s.deptNames.get(project.deptCode) ?? project.deptCode,
      industry: s.industryNames.get(project.industryCode) ?? project.industryCode,
      batch: project.batchId ? (s.batchNames.get(project.batchId) ?? null) : null,
      projectStatus: s.progressOf(project.id).label,
    };
  };

  const describeRounds = async (activityId: string) => {
    const row = rowsByActivity.get(activityId);
    const executions = (await repos.executions.listExecutionsByActivity(activityId))
      .filter((e) => e.lifecycleStatus !== 'PREPARING')
      .sort((a, b) => a.sequenceNo - b.sequenceNo);
    return executions.map((e, idx) => {
      const base = { roundId: e.id, round: idx + 1, depth: e.depth };
      if (e.isRevoked) {
        return { ...base, state: 'REVOKED', revokeReason: e.revokeReason ?? null };
      }
      if (e.lifecycleStatus === 'SCORING') {
        const current = row?.currentExecutionId === e.id;
        return {
          ...base,
          state: 'SCORING',
          progress: current
            ? { assigned: row?.scoringAssigned ?? 0, submitted: row?.scoringSubmitted ?? 0 }
            : null,
        };
      }
      const overall = isOverallScore(e.overallScore) ? e.overallScore : null;
      const meta = new Map(
        e.rubricSnapshot.dimensions.flatMap((d) =>
          d.items.map((it) => [it.itemId, { dimension: d.title, title: it.title }] as const),
        ),
      );
      return {
        ...base,
        state: 'RELEASED',
        outcome: e.outcome ?? null,
        finalScore: e.finalScore ?? null,
        passScore: overall?.passScore ?? null,
        capped: e.isCapped ?? false,
        submittedExpertCount: e.submittedExpertCount ?? null,
        completedAt: e.completedAt ?? null,
        summaryComment: e.summaryComment ?? null,
        subjectiveScore: overall?.subjectiveScore ?? null,
        objectiveScore: overall?.objectiveScore ?? null,
        bonusScore: overall?.bonusScore ?? null,
        totalScore: overall?.totalScore ?? null,
        maxScoreSum: overall?.maxScoreSum ?? null,
        failedPassItems: (overall?.failedPassItemIds ?? []).map((id) => meta.get(id)?.title ?? id),
        itemResults: (overall?.items ?? [])
          .filter((i) => i.itemType !== 'TEXT')
          .map((i) => ({
            dimension: meta.get(i.itemId)?.dimension ?? null,
            title: meta.get(i.itemId)?.title ?? i.itemId,
            source: i.source,
            itemType: i.itemType,
            bonus: i.bonus ?? false,
            score: i.score ?? null,
            maxScore: i.maxScore ?? null,
            passed: i.itemType === 'PASS_FAIL' ? (i.passed ?? null) : null,
            votes: i.votes ?? null,
            notApplicable: i.notApplicable ?? false,
            counts: i.counts ?? null,
          })),
      };
    });
  };

  const dataSource: DashboardAnalysisDataSource = {
    async getOverview() {
      if (resolved.overview) {
        const o = resolved.overview;
        // 去掉内部 id，模型只用编号与名称
        return {
          scope: resolved.scopeLabel,
          totals: o.totals,
          byBatch: o.byBatch.map(({ batchId: _id, ...rest }) => rest),
          byStage: o.byStage,
          byReview: o.byReview.map(({ reviewId: _id, ...rest }) => rest),
        };
      }
      const projectId = (resolved.scope as { projectId: string }).projectId;
      return {
        scope: resolved.scopeLabel,
        project: await projectBasics(projectId),
        totals: summarizeDashboardItems(resolved.rows),
      };
    },

    async listProjects() {
      const s = await loadShared();
      const byProject = new Map<string, DashboardItemRow[]>();
      for (const r of resolved.rows) {
        const list = byProject.get(r.projectId) ?? [];
        list.push(r);
        byProject.set(r.projectId, list);
      }
      const ids = projectIds.slice(0, MAX_LISTED_PROJECTS);
      const projects = [];
      for (const id of ids) {
        const basics = await projectBasics(id);
        if (!basics) continue;
        projects.push({
          ...basics,
          reviewItems: (byProject.get(id) ?? []).map((r) => {
            const review = s.reviews.get(r.reviewId);
            return {
              reviewCode: review?.reviewCode ?? null,
              reviewTitle: review?.title ?? null,
              stageName: s.stageNames.get(r.stageCode) ?? r.stageCode,
              status: r.status,
              roundCount: r.roundCount,
              scoring:
                r.scoringAssigned > 0
                  ? { assigned: r.scoringAssigned, submitted: r.scoringSubmitted }
                  : null,
            };
          }),
        });
      }
      return {
        projectCount: projectIds.length,
        truncated: projectIds.length > MAX_LISTED_PROJECTS,
        projects,
      };
    },

    async getProjectDetail(projectCode) {
      const project = await repos.projects.findProjectByCode(String(projectCode).trim());
      if (!project || !projectIdSet.has(project.id)) {
        throw new Error(`项目编号 ${projectCode} 不在本次分析范围内`);
      }
      const s = await loadShared();
      const activities = sortActivitiesByStageAndOrder(
        (await repos.activities.listActivitiesByProject(project.id)).filter((a) =>
          rowsByActivity.has(a.id),
        ),
      );
      const reviewItems = [];
      for (const a of activities) {
        const review = a.reviewId ? s.reviews.get(a.reviewId) : undefined;
        reviewItems.push({
          reviewCode: review?.reviewCode ?? null,
          reviewTitle: review?.title ?? null,
          reviewKind: review?.kindName ?? null,
          stageName: s.stageNames.get(a.stageCode) ?? a.stageName,
          status: a.status,
          materials: [...(review?.materials ?? []), ...a.materials].map((m) => ({
            title: m.title,
            description: m.description ?? null,
            isOnline: m.isOnline,
          })),
          rounds: await describeRounds(a.id),
        });
      }
      return { project: await projectBasics(project.id), reviewItems };
    },

    async getRoundSubmissions(roundId) {
      const id = String(roundId).trim();
      const e = UUID_RE.test(id) ? await repos.executions.findExecutionById(id) : undefined;
      if (
        !e ||
        !rowsByActivity.has(e.activityId) ||
        e.isRevoked ||
        e.lifecycleStatus !== 'COMPLETED'
      ) {
        throw new Error('只能读取本次分析范围内已出分轮次的明细');
      }
      const [assignments, submitted] = await Promise.all([
        repos.executions.listExecutionAssignments(e.id),
        repos.executions.listExecutionSubmissionsWithUsers(e.id),
      ]);
      const active = new Set(
        assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
      );
      const itemById = new Map(
        e.rubricSnapshot.dimensions.flatMap((d) =>
          d.items.map((it) => [it.itemId, { dimension: d.title, item: it }]),
        ),
      );
      return {
        roundId: e.id,
        rubric: {
          passScore: e.rubricSnapshot.verdictRule.passScore ?? null,
          dimensions: e.rubricSnapshot.dimensions.map((d) => ({
            title: d.title,
            maxScore: d.maxScore ?? null,
            items: d.items.map((it) => ({
              title: it.title,
              source: itemSource(it),
              itemType: itemType(it),
              bonus: it.bonus ?? false,
              rule: describeItemRule(it),
            })),
          })),
        },
        overall: isOverallScore(e.overallScore)
          ? {
              subjectiveScore: e.overallScore.subjectiveScore,
              objectiveScore: e.overallScore.objectiveScore,
              bonusScore: e.overallScore.bonusScore,
              totalScore: e.overallScore.totalScore,
              finalScore: e.overallScore.finalScore,
              outcome: e.overallScore.outcome,
            }
          : null,
        experts: submitted
          .filter((sub) => active.has(sub.expertId))
          .map((sub, idx) => ({
            no: idx + 1,
            subjectiveTotal: sumExpertScore(e.rubricSnapshot, sub.score),
            overallComment: sub.overallComment.trim(),
            items: sub.score.items.map((r) => {
              const m = itemById.get(r.itemId);
              return {
                dimension: m?.dimension ?? null,
                title: m?.item.title ?? r.itemId,
                score: r.score ?? null,
                passed: r.passed ?? null,
                comment: r.comment,
              };
            }),
          })),
      };
    },
  };

  const allowedRefs = async () => {
    const s = await loadShared();
    const refs = new Set<string>();
    for (const id of projectIds) {
      const code = s.projects.get(id)?.project.projectCode;
      if (code) refs.add(code);
    }
    if (resolved.scope.type === 'PROJECT') {
      const p = await repos.projects.findProjectById(resolved.scope.projectId);
      if (p) refs.add(p.projectCode);
    }
    for (const r of resolved.rows) {
      const code = s.reviews.get(r.reviewId)?.reviewCode;
      if (code) refs.add(code);
    }
    return [...refs];
  };

  return { dataSource, allowedRefs };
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
    batchId: query.batchId || null,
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

/** 生成前的检查（权限、范围、模型）在开始推送进度之前完成，错误按普通接口返回。 */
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
