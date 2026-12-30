/**
 * 结果看板（规则统计）。
 * 看板只读，不改变任何业务状态：整体视图用仓储的只读聚合查询取评审项行，再由领域纯函数分组汇总；
 * 单项目视图读取项目各环节的评审项与执行节点，意见按轮次汇总（每轮只含本轮）。
 * 打分中的轮次也给出已提交专家的明细（用户确认：看板放宽盲评，已提交的可看，未提交的看不到；
 * 但本轮的同组专家不可看，只给提交人数）；
 * 已废止的轮次只给状态与原因。明细不署名，按提交先后编号；整体视图不提供按专家统计的打分，提交进度只含人数。
 */
import { DomainError } from '../../domain/src/common/errors.ts';
import {
  type DashboardGroupStats,
  groupDashboardItems,
  summarizeDashboardItems,
} from '../../domain/src/review/dashboard.ts';
import { sortActivitiesByStageAndOrder } from '../../domain/src/research/actions.ts';
import { isOverallScore } from '../../domain/src/review/types.ts';
import { sumExpertScore } from '../../rubric-core/src/index.ts';
import type { QueryInput, UseCaseContext } from './context.ts';
import { loadProjectProgress } from './projects.ts';
import { confirmedExecutionIds } from './review-confirmations.ts';
import { itemStatusForRole, seesUnconfirmedResults } from './review-shared.ts';
import { can, isScoreBlind } from '../../domain/src/common/permissions.ts';
import { STAGES } from '../../domain/src/research/stages.ts';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 筛选里的 id 必须是有效的 id，否则按“不存在”处理（避免把无效值交给数据库）。 */
function assertIdShape(value: string, what: string): void {
  if (!UUID_RE.test(value)) throw new DomainError('NOT_FOUND', `${what}不存在`);
}

export async function getDashboardOverview(
  ctx: UseCaseContext,
  input: { query: QueryInput<'dashboardOverview'> },
) {
  const { repos } = ctx;
  const projectSetId = input.query.projectSetId || undefined;
  const stageCode = input.query.stageCode ? input.query.stageCode.toUpperCase() : undefined;
  const reviewId = input.query.reviewId || undefined;

  const [stages, projectSets, reviews] = await Promise.all([
    Promise.resolve(STAGES),
    repos.projectSets.listProjectSets(),
    repos.reviews.listReviews({}),
  ]);
  if (projectSetId) {
    assertIdShape(projectSetId, '项目集');
    if (!projectSets.some((b) => b.id === projectSetId)) {
      throw new DomainError('NOT_FOUND', '项目集不存在');
    }
  }
  if (stageCode && !stages.some((s) => s.stageCode === stageCode)) {
    throw new DomainError('NOT_FOUND', `环节 ${stageCode} 不存在`);
  }
  if (reviewId) {
    assertIdShape(reviewId, '评审');
    if (!reviews.some((r) => r.id === reviewId)) {
      throw new DomainError('NOT_FOUND', '评审不存在');
    }
  }

  const rows = await repos.dashboard.listDashboardItems({ projectSetId, stageCode, reviewId });

  const stageOrder = [...stages].sort((a, b) => a.sortOrder - b.sortOrder);
  const stageByCode = new Map<string, (typeof stages)[number]>(stages.map((s) => [s.stageCode, s]));
  const projectSetOrder = [...projectSets].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code),
  );
  const projectSetById = new Map(projectSets.map((b) => [b.id, b]));
  const reviewById = new Map(reviews.map((r) => [r.id, r]));
  // 评审按创建先后倒序（与评审列表一致）
  const reviewOrder = reviews.map((r) => r.id);

  const withStats = <T extends object>(base: T, stats: DashboardGroupStats) => ({
    ...base,
    ...stats,
  });

  return {
    filters: {
      projectSetId: projectSetId ?? null,
      stageCode: stageCode ?? null,
      reviewId: reviewId ?? null,
    },
    totals: summarizeDashboardItems(rows),
    byProjectSet: groupDashboardItems(rows, (r) => r.projectSetId, [
      ...projectSetOrder.map((b) => b.id as string | null),
      null,
    ]).map(({ key, stats }) =>
      withStats(
        {
          projectSetId: key,
          code: key ? (projectSetById.get(key)?.code ?? null) : null,
          projectSetName: key ? (projectSetById.get(key)?.name ?? key) : '（无项目集）',
        },
        stats,
      ),
    ),
    byStage: groupDashboardItems(
      rows,
      (r) => r.stageCode,
      stageOrder.map((s) => s.stageCode),
    ).map(({ key, stats }) =>
      withStats({ stageCode: key, stageName: stageByCode.get(key)?.name ?? key }, stats),
    ),
    byReview: groupDashboardItems(rows, (r) => r.reviewId, reviewOrder).map(({ key, stats }) => {
      const review = reviewById.get(key);
      return withStats(
        {
          reviewId: key,
          reviewCode: review?.reviewCode ?? null,
          title: review?.title ?? key,
          status: review?.status ?? null,
          kindName: review?.kindName ?? null,
          stageCode: review?.stageCode ?? null,
          stageName: review?.stageName ?? null,
        },
        stats,
      );
    }),
    // 选定一次评审时给出各评审项的进度（只含人数）。
    items: reviewId
      ? rows.map((r) => ({
          activityId: r.activityId,
          projectId: r.projectId,
          projectCode: r.projectCode,
          projectName: r.projectName,
          projectSetName: r.projectSetId
            ? (projectSetById.get(r.projectSetId)?.name ?? null)
            : null,
          status: r.status,
          advisory: r.advisory,
          roundCount: r.roundCount,
          scoringAssigned: r.scoringAssigned,
          scoringSubmitted: r.scoringSubmitted,
        }))
      : null,
  };
}

export async function getProjectDashboard(ctx: UseCaseContext, input: { projectId: string }) {
  const { repos, actor } = ctx;
  if (isScoreBlind(actor)) {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员不能查看评审结果与专家意见');
  }
  const projectId = String(input.projectId);
  assertIdShape(projectId, '项目');
  const project = await repos.projects.findProjectById(projectId);
  if (!project) throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  if (!can(actor, 'PROJECT_VIEW_ALL')) {
    const role = await repos.projects.getProjectMemberRole(projectId, actor.id);
    if (!role) throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  }

  const [stages, projectSet, activities, progressOf] = await Promise.all([
    Promise.resolve(STAGES),
    project.projectSetId ? repos.projectSets.findProjectSetById(project.projectSetId) : undefined,
    repos.activities.listActivitiesByProject(projectId),
    loadProjectProgress(repos, [projectId]),
  ]);
  const stageByCode = new Map(stages.map((s) => [s.stageCode, s]));

  const reviewItems = sortActivitiesByStageAndOrder(
    activities.filter((a) => a.activityType === 'REVIEW'),
  );
  const reviewIds = [
    ...new Set(reviewItems.map((a) => a.reviewId).filter((id): id is string => Boolean(id))),
  ];
  const reviewActivityIds = reviewItems.map((a) => a.id);

  const [reviews, allExecutions] = await Promise.all([
    repos.reviews.findReviewsByIds(reviewIds),
    repos.executions.listExecutionsByActivityIds(reviewActivityIds),
  ]);
  const reviewById = new Map(reviews.map((r) => [r.id, r]));
  const confirmed = await confirmedExecutionIds(
    repos,
    allExecutions.map((e) => e.id),
  );
  const seesUnconfirmed = seesUnconfirmedResults(actor);

  const execsByActivity = new Map<string, typeof allExecutions>();
  const detailExecIds: string[] = [];
  for (const e of allExecutions) {
    const list = execsByActivity.get(e.activityId);
    if (list) list.push(e);
    else execsByActivity.set(e.activityId, [e]);
    if ((e.lifecycleStatus === 'COMPLETED' && !e.isRevoked) || e.lifecycleStatus === 'SCORING') {
      detailExecIds.push(e.id);
    }
  }

  const [allAssignments, allSubmissions] = await Promise.all([
    repos.executions.listAssignmentsByExecutionIds(detailExecIds),
    repos.executions.listSubmissionsByExecutionIds(detailExecIds),
  ]);
  const assignmentsByExec = new Map<string, typeof allAssignments>();
  for (const a of allAssignments) {
    const list = assignmentsByExec.get(a.executionId);
    if (list) list.push(a);
    else assignmentsByExec.set(a.executionId, [a]);
  }
  const submissionsByExec = new Map<string, typeof allSubmissions>();
  for (const s of allSubmissions) {
    const list = submissionsByExec.get(s.executionId);
    if (list) list.push(s);
    else submissionsByExec.set(s.executionId, [s]);
  }

  const items = reviewItems.map((activity) => {
    const executions = (execsByActivity.get(activity.id) ?? []).sort(
      (a, b) => a.sequenceNo - b.sequenceNo,
    );
    const rounds = executions
      .filter((e) => e.lifecycleStatus !== 'PREPARING')
      .map((e) => {
        // 已出分的轮次给出本轮结论与意见；打分中的轮次给出提交人数；已废止的只给状态与原因。
        // 项目人员在评审确认后才看到结论与意见：还没有确认的看到的是等待确认，打分中的只看到人数。
        // 业务管理员与领导在打分中也能看到已提交专家的明细。
        const completed = e.lifecycleStatus === 'COMPLETED' && !e.isRevoked;
        const awaitingConfirmation = completed && !confirmed.has(e.id);
        const released = completed && (!awaitingConfirmation || seesUnconfirmed);
        const scoring = e.lifecycleStatus === 'SCORING';
        const overall = released && isOverallScore(e.overallScore) ? e.overallScore : null;
        let assignedCount: number | null = null;
        let submittedCount = 0;
        let details: Array<{
          no: number;
          totalScore: number | null;
          comment: string;
          submittedAt: string | null;
        }> = [];
        if (released || scoring) {
          const assignments = assignmentsByExec.get(e.id) ?? [];
          const submitted = submissionsByExec.get(e.id) ?? [];
          const active = new Set(
            assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
          );
          if (scoring) assignedCount = active.size;
          submittedCount = submitted.filter((s) => active.has(s.expertId)).length;
          // 打分中的轮次，本轮的专家（含被更换的）不能经看板看到同组专家的明细。
          const inSameGroup = scoring && assignments.some((a) => a.userId === actor.id);
          const showDetails = released || (scoring && seesUnconfirmed && !inSameGroup);
          // 只计本轮有效分配专家的提交；被更换的专家不计。不署名，按提交先后编号。
          details = submitted
            .filter((s) => active.has(s.expertId))
            .filter(() => showDetails)
            .map((s, idx) => ({
              no: idx + 1,
              // 该专家主观计分项（含加分项）合计
              totalScore: sumExpertScore(e.rubricSnapshot, s.score),
              comment: s.overallComment.trim(),
              submittedAt: s.submittedAt ?? null,
            }));
        }
        return {
          executionId: e.id,
          depth: e.depth,
          lifecycleStatus: e.lifecycleStatus,
          isRevoked: e.isRevoked,
          revokeReason: e.isRevoked ? (e.revokeReason ?? null) : null,
          awaitingConfirmation,
          outcome: released ? (e.outcome ?? null) : null,
          finalScore: released ? (e.finalScore ?? null) : null,
          passScore: overall?.passScore ?? null,
          completedAt: e.completedAt ?? null,
          summaryComment: released ? (e.summaryComment ?? null) : null,
          /** 打分中的轮次：有效分配的专家人数与已提交人数（同组专家也可见人数）；其他轮次为 null。 */
          progress: scoring ? { assigned: assignedCount ?? 0, submitted: submittedCount } : null,
          /** 本轮已提交专家的明细（不署名）。 */
          details,
          /** 本轮意见汇编：已提交专家的总体意见。 */
          opinions: details.map((d) => d.comment).filter((c) => c.length > 0),
        };
      });
    const review = activity.reviewId ? reviewById.get(activity.reviewId) : undefined;
    return {
      activityId: activity.id,
      stageCode: activity.stageCode,
      title: activity.title,
      status: itemStatusForRole(
        activity.status,
        rounds.find((r) => r.executionId === activity.currentExecutionId)?.awaitingConfirmation ??
          false,
        actor,
      ),
      review: review ? { id: review.id, reviewCode: review.reviewCode, title: review.title } : null,
      rounds,
    };
  });

  // 按环节分组成时间线（环节顺序，环节内按评审项顺序）。
  const stageCodes = [...new Set(reviewItems.map((a) => a.stageCode))];
  const timeline = stageCodes.map((code) => {
    const stage = stageByCode.get(code);
    const first = reviewItems.find((a) => a.stageCode === code)!;
    return {
      stageCode: code,
      stageName: stage?.name ?? first.stageName,
      sortOrder: stage?.sortOrder ?? first.stageOrder,
      items: items.filter((i) => i.stageCode === code),
    };
  });

  return {
    project: {
      id: project.id,
      projectCode: project.projectCode,
      name: project.name,
      projectSetName: projectSet?.name ?? null,
    },
    progress: progressOf(projectId),
    stages: timeline,
  };
}
