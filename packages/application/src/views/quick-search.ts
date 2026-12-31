/**
 * 全局快速定位检索（DOC-10 §6.1）：
 * 支撑前端 Ctrl/Cmd + K 与未来 MCP 实体检索；严格遵守当前用户的可见范围与成绩盲视规则。
 */
import { can, isScoreBlind } from '../../../domain/src/common/permissions.ts';
import { canViewSkeletonProject } from '../../../domain/src/research/actions.ts';
import type { UseCaseContext } from '../context.ts';

export type QuickSearchEntityType =
  | 'PROJECT_SET'
  | 'PROJECT'
  | 'REVIEW'
  | 'CAPABILITY'
  | 'ACHIEVEMENT';

export interface QuickSearchItem {
  entityType: QuickSearchEntityType;
  id: string;
  code: string;
  title: string;
  subtitle: string;
  route: string;
}

const MAX_ITEMS = 20;

export async function quickSearch(ctx: UseCaseContext, input: { q?: string }) {
  const { repos, actor } = ctx;
  const keyword = String(input.q ?? '')
    .trim()
    .toLowerCase();

  // 系统管理员严格成绩盲视：不检索业务项目、评审与能力目录
  if (isScoreBlind(actor)) {
    return { items: [] as QuickSearchItem[] };
  }

  const matches = (...fields: Array<string | null | undefined>) =>
    !keyword || fields.some((f) => (f ?? '').toLowerCase().includes(keyword));

  const items: QuickSearchItem[] = [];

  const [projectSets, projectRows, memberIds, expertProjectIds, capabilities, achievements] =
    await Promise.all([
      repos.projectSets.listProjectSets(),
      repos.projects.listProjects({}),
      repos.projects.listMemberProjectIds(actor.id),
      repos.projects.listExpertAssignedProjectIds(actor.id),
      repos.capabilities.listCapabilities({}),
      repos.capabilities.listAchievements({}),
    ]);
  const memberProjectSet = new Set(memberIds);
  const expertProjectSet = new Set(expertProjectIds);
  const projects = projectRows.map((r) => r.project);

  for (const ps of projectSets) {
    if (items.length >= MAX_ITEMS) break;
    if (matches(ps.code, ps.name, ps.description)) {
      items.push({
        entityType: 'PROJECT_SET',
        id: ps.id,
        code: ps.code,
        title: ps.name,
        subtitle: '项目集',
        route: `/project-sets/${ps.id}/tasks`,
      });
    }
  }

  for (const p of projects) {
    if (items.length >= MAX_ITEMS) break;
    if (!matches(p.projectCode, p.name, p.deptCode)) continue;
    const ok = canViewSkeletonProject({
      project: p,
      userId: actor.id,
      userDeptCode: actor.deptCode,
      viewer: actor,
      isMember: memberProjectSet.has(p.id),
      isAssignedExpert: expertProjectSet.has(p.id),
    });
    if (!ok) continue;
    items.push({
      entityType: 'PROJECT',
      id: p.id,
      code: p.projectCode,
      title: p.name,
      subtitle: `${p.deptCode} · ${p.industryCode}`,
      route: `/projects/${p.id}`,
    });
  }

  if (can(actor, 'REVIEW_MANAGE') && items.length < MAX_ITEMS) {
    const reviews = await repos.reviews.listReviews({});
    for (const r of reviews) {
      if (items.length >= MAX_ITEMS) break;
      if (matches(r.reviewCode, r.title)) {
        items.push({
          entityType: 'REVIEW',
          id: r.id,
          code: r.reviewCode,
          title: r.title,
          subtitle: r.stageName ?? r.stageCode,
          route: `/reviews/${r.id}`,
        });
      }
    }
  }

  for (const c of capabilities) {
    if (items.length >= MAX_ITEMS) break;
    if (matches(c.name, c.capabilityType, c.version)) {
      items.push({
        entityType: 'CAPABILITY',
        id: c.id,
        code: c.version ?? '',
        title: c.name,
        subtitle: c.capabilityType ?? '',
        route: '/capabilities',
      });
    }
  }

  for (const a of achievements) {
    if (items.length >= MAX_ITEMS) break;
    if (matches(a.title, a.achievementType, a.registrationNo)) {
      items.push({
        entityType: 'ACHIEVEMENT',
        id: a.id,
        code: a.registrationNo ?? a.achievementType,
        title: a.title,
        subtitle: a.achievementType,
        route: '/achievements',
      });
    }
  }

  return { items };
}
