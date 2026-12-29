/**
 * 结果看板 AI 分析的只读数据源：按分析范围装配模型可调用的读取函数（项目、评审与评分规则、
 * 各轮结果与逐项汇总、专家逐项填报、材料），只给已出分的明细，专家不署名。
 */
import type {
  DashboardAnalysisDataSource,
  DashboardAnalysisScope,
} from '../../domain/src/review/dashboard-analysis.ts';
import {
  type DashboardItemRow,
  summarizeDashboardItems,
} from '../../domain/src/review/dashboard.ts';
import { sortActivitiesByStageAndOrder } from '../../domain/src/research/actions.ts';
import { isOverallScore } from '../../domain/src/review/types.ts';
import {
  describeItemRule,
  itemSource,
  itemType,
  sumExpertScore,
} from '../../rubric-core/src/index.ts';
import type { UseCaseContext } from './context.ts';
import { getDashboardOverview } from './dashboard.ts';
import { loadProjectProgress } from './projects.ts';
import { STAGES } from '../../domain/src/research/stages.ts';

export interface ResolvedScope {
  scope: DashboardAnalysisScope;
  scopeKey: string;
  scopeLabel: string;
  rows: DashboardItemRow[];
  /** 整体视图的看板统计（单项目为 null）。 */
  overview: Awaited<ReturnType<typeof getDashboardOverview>> | null;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 一次分析里列出的项目上限；更多时告诉模型列表已截断。 */
const MAX_LISTED_PROJECTS = 200;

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
    projectSetNames: Map<string, string>;
    deptNames: Map<string, string>;
    industryNames: Map<string, string>;
    projects: Map<string, Awaited<ReturnType<typeof repos.projects.listProjects>>[number]>;
    progressOf: (projectId: string) => { label: string };
  }> | null = null;
  const loadShared = () => {
    shared ??= (async () => {
      const [reviews, stages, projectSets, depts, industries, projects, progressOf] =
        await Promise.all([
          repos.reviews.listReviews({}),
          Promise.resolve(STAGES),
          repos.projectSets.listProjectSets(),
          repos.systemConfig.listDicts('DEPT', true),
          repos.systemConfig.listDicts('INDUSTRY', true),
          repos.projects.listProjects(),
          loadProjectProgress(repos, projectIds),
        ]);
      return {
        reviews: new Map(reviews.map((r) => [r.id, r])),
        stageNames: new Map(stages.map((s) => [s.stageCode, s.name])),
        projectSetNames: new Map(projectSets.map((b) => [b.id, b.name])),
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
      projectSet: project.projectSetId
        ? (s.projectSetNames.get(project.projectSetId) ?? null)
        : null,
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
          byProjectSet: o.byProjectSet.map(({ projectSetId: _id, ...rest }) => rest),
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
              advisory: r.advisory,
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
