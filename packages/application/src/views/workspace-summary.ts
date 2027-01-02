/**
 * 角色工作台语义聚合视图（DOC-10 §6.1）：
 * 按当前用户角色返回首页所需的高内聚待办与项目集概览，系统管理员严格保持成绩盲视。
 */
import { can, isScoreBlind } from '../../../domain/src/common/permissions.ts';
import { explainProjectStage, STAGES } from '../../../domain/src/research/stages.ts';
import type { UseCaseContext } from '../context.ts';
import { createEntityLoader } from '../data-access/index.ts';
import { loadProjectRecords } from '../projects.ts';

export type WorkspaceRoleMode = 'SYS_ADMIN' | 'LEADER' | 'BIZ_ADMIN' | 'EXPERT' | 'MEMBER';

export interface WorkspacePendingItem {
  kind: 'REVIEW_CONFIRM' | 'REVIEW_ORGANIZE' | 'INITIATION_CONFIRM' | 'CHECK_CONFIRM';
  title: string;
  subtitle: string;
  route: string;
}

export interface WorkspaceProjectSetSnapshot {
  id: string;
  code: string;
  name: string;
  totalProjects: number;
  stageCounts: Array<{ stageCode: string; name: string; count: number }>;
}

export async function getWorkspaceSummary(ctx: UseCaseContext) {
  const { repos, actor } = ctx;

  // 系统管理员严格成绩盲视：仅返回运维摘要，不碰任何项目/评审业务数据
  if (isScoreBlind(actor)) {
    const models = await repos.models.listModels();
    const activeModels = models.filter((m) => m.isActive).length;
    return {
      roleMode: 'SYS_ADMIN' as WorkspaceRoleMode,
      pendingConfirmations: [] as WorkspacePendingItem[],
      pendingOrganization: [] as WorkspacePendingItem[],
      myProjects: [] as Array<{
        id: string;
        projectCode: string;
        name: string;
        stageLabel: string;
        reason: string;
        nextGate: string | null;
      }>,
      projectSetSnapshots: [] as WorkspaceProjectSetSnapshot[],
      opsSummary: { totalModels: models.length, activeModels },
    };
  }

  const roleMode: WorkspaceRoleMode = actor.isLeader
    ? 'LEADER'
    : actor.isBizAdmin
      ? 'BIZ_ADMIN'
      : actor.isExpert
        ? 'EXPERT'
        : 'MEMBER';

  const [projectSets, projectRows] = await Promise.all([
    repos.projectSets.listProjectSets(),
    repos.projects.listProjects({}),
  ]);
  const projects = projectRows.map((r) => r.project);
  const recordOf = await loadProjectRecords(
    repos,
    projects.map((p) => p.id),
  );

  const projectSetSnapshots: WorkspaceProjectSetSnapshot[] = projectSets.map((ps) => {
    const psProjects = projects.filter((p) => p.projectSetId === ps.id);
    const counts = new Map<string, number>();
    for (const p of psProjects) {
      const exp = explainProjectStage(recordOf(p.id));
      const key = exp.stageCode ?? exp.outcome;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return {
      id: ps.id,
      code: ps.code,
      name: ps.name,
      totalProjects: psProjects.length,
      stageCounts: STAGES.map((s) => ({
        stageCode: s.stageCode,
        name: s.name,
        count: counts.get(s.stageCode) ?? 0,
      })),
    };
  });

  const pendingConfirmations: WorkspacePendingItem[] = [];
  const pendingOrganization: WorkspacePendingItem[] = [];

  // 业务管理员：聚合待确认（已出分未确认的评审轮次、立项评审已通过但未立项确认的项目）与待组织（筹备中缺模型/未开评评审）
  if (can(actor, 'EXECUTION_ORCHESTRATE')) {
    const reviews = await repos.reviews.listReviews({});
    const openReviews = reviews.filter((r) => r.status !== 'CLOSED');
    const reviewIds = openReviews.map((r) => r.id);
    const baselines =
      reviewIds.length > 0 ? await repos.rubrics.listReviewBaselineSummaries(reviewIds) : [];
    const baselineByReview = new Map(baselines.map((b) => [b.reviewId, b]));

    const loader = createEntityLoader(repos);
    const activitiesByReview = await loader.loadActivitiesByReviews(reviewIds);
    const allReviewItems = openReviews.map((r) => ({
      review: r,
      items: activitiesByReview.get(r.id) ?? [],
    }));
    const allActivityIds = allReviewItems.flatMap((x) => x.items.map((a) => a.id));
    const allExecSummaries =
      allActivityIds.length > 0
        ? await repos.executions.listExecutionSummariesByActivityIds(allActivityIds)
        : [];
    const execsByActivity = new Map<string, typeof allExecSummaries>();
    for (const e of allExecSummaries) {
      const list = execsByActivity.get(e.activityId) ?? [];
      list.push(e);
      execsByActivity.set(e.activityId, list);
    }

    for (const { review: r, items } of allReviewItems) {
      const b = baselineByReview.get(r.id);
      if (r.status === 'PLANNING') {
        if (!r.reviewModelId) {
          pendingOrganization.push({
            kind: 'REVIEW_ORGANIZE',
            title: r.title,
            subtitle: `${r.reviewCode} · 未选择评审模型`,
            route: `/reviews/${r.id}`,
          });
        } else if (!b || !b.confirmedAt) {
          pendingOrganization.push({
            kind: 'REVIEW_ORGANIZE',
            title: r.title,
            subtitle: `${r.reviewCode} · 评分模型待确认`,
            route: `/reviews/${r.id}`,
          });
        }
      }

      for (const item of items) {
        for (const e of execsByActivity.get(item.id) ?? []) {
          if (e.lifecycleStatus === 'COMPLETED' && !e.isRevoked && !e.confirmedAt) {
            pendingConfirmations.push({
              kind: 'REVIEW_CONFIRM',
              title: `${r.title}（第 ${e.depth} 轮）`,
              subtitle: `${r.reviewCode} · 已出分待确认`,
              route: `/executions/${e.id}/result`,
            });
          }
        }
      }
    }

    // 检查立项评审已通过但尚未登记立项确认的项目
    const reviewResults = await repos.projects.listReviewItemResults(projects.map((p) => p.id));
    const initPassedIds = new Set(
      reviewResults
        .filter((x) => x.stageCode === 'INITIATION' && x.status === 'PASSED' && !x.advisory)
        .map((x) => x.projectId),
    );
    for (const p of projects) {
      const rec = recordOf(p.id);
      if (rec.initiation === null && !rec.initiationTerminated && initPassedIds.has(p.id)) {
        pendingConfirmations.push({
          kind: 'INITIATION_CONFIRM',
          title: `${p.name} · 立项确认`,
          subtitle: `${p.projectCode} · 立项评审已通过，待登记立项确认`,
          route: `/projects/${p.id}`,
        });
      }
    }
  }

  // 本人负责/参与的项目（含推出依据）
  const myProjects = projects
    .filter((p) => p.ownerId === actor.id)
    .map((p) => {
      const exp = explainProjectStage(recordOf(p.id));
      return {
        id: p.id,
        projectCode: p.projectCode,
        name: p.name,
        stageLabel: exp.label,
        reason: exp.reason,
        nextGate: exp.nextGate,
      };
    });

  return {
    roleMode,
    pendingConfirmations,
    pendingOrganization,
    myProjects,
    projectSetSnapshots,
    opsSummary: null,
  };
}
