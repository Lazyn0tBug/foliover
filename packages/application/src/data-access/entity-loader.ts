import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import type { Activity, ProjectSet, SkeletonProject } from '../../../domain/src/research/types.ts';
import type { Review } from '../../../domain/src/review/types.ts';

/**
 * 请求级批量实体装载器（DOC-10 §5.5）：
 * 在单次请求生命周期内按需收集 ID、自动去重、走单次批量 SQL 查询并缓存在请求内 Map 中，
 * 消除业务读模型中的全表拉取与 N+1 查询。
 */
export interface EntityLoader {
  loadProjects(ids: readonly string[]): Promise<Map<string, SkeletonProject>>;
  loadProjectSets(ids?: readonly string[]): Promise<Map<string, ProjectSet>>;
  loadReviews(ids?: readonly string[]): Promise<Map<string, Review>>;
  loadConfirmedExecutionIds(ids: readonly string[]): Promise<Set<string>>;
  loadActivitiesByReviews(reviewIds: readonly string[]): Promise<Map<string, Activity[]>>;
}

export function createEntityLoader(
  repos: Pick<
    RepositoryBundle,
    'projects' | 'projectSets' | 'reviews' | 'executions' | 'activities'
  >,
): EntityLoader {
  const projectCache = new Map<string, SkeletonProject | null>();
  let projectSetMap: Map<string, ProjectSet> | null = null;
  let reviewMap: Map<string, Review> | null = null;
  const confirmedCache = new Map<string, boolean>();
  const activitiesByReviewCache = new Map<string, Activity[]>();

  return {
    async loadProjects(ids) {
      const missing = [...new Set(ids)].filter((id) => id && !projectCache.has(id));
      if (missing.length > 0) {
        const rows = await repos.projects.findProjectsByIds(missing);
        const found = new Set<string>();
        for (const p of rows) {
          projectCache.set(p.id, p);
          found.add(p.id);
        }
        for (const id of missing) {
          if (!found.has(id)) projectCache.set(id, null);
        }
      }
      const out = new Map<string, SkeletonProject>();
      for (const id of ids) {
        const p = projectCache.get(id);
        if (p) out.set(id, p);
      }
      return out;
    },

    async loadProjectSets(ids) {
      if (ids && ids.length === 0) return new Map();
      if (!projectSetMap) {
        const all = await repos.projectSets.listProjectSets();
        projectSetMap = new Map(all.map((ps) => [ps.id, ps]));
      }
      if (!ids) return new Map(projectSetMap);
      const out = new Map<string, ProjectSet>();
      for (const id of ids) {
        const ps = projectSetMap.get(id);
        if (ps) out.set(id, ps);
      }
      return out;
    },

    async loadReviews(ids) {
      if (ids && ids.length === 0) return new Map();
      if (!reviewMap) {
        const all = await repos.reviews.listReviews({});
        reviewMap = new Map(all.map((r) => [r.id, r]));
      }
      if (!ids) return new Map(reviewMap);
      const out = new Map<string, Review>();
      for (const id of ids) {
        const r = reviewMap.get(id);
        if (r) out.set(id, r);
      }
      return out;
    },

    async loadConfirmedExecutionIds(ids) {
      const missing = [...new Set(ids)].filter((id) => id && !confirmedCache.has(id));
      if (missing.length > 0) {
        const confirmed = new Set(await repos.executions.listConfirmedExecutionIds(missing));
        for (const id of missing) {
          confirmedCache.set(id, confirmed.has(id));
        }
      }
      const out = new Set<string>();
      for (const id of ids) {
        if (confirmedCache.get(id)) out.add(id);
      }
      return out;
    },

    async loadActivitiesByReviews(reviewIds) {
      const missing = [...new Set(reviewIds)].filter(
        (id) => id && !activitiesByReviewCache.has(id),
      );
      if (missing.length > 0) {
        const rows = await repos.activities.listActivitiesByReviews(missing);
        for (const id of missing) activitiesByReviewCache.set(id, []);
        for (const row of rows) {
          if (!row.reviewId) continue;
          const bucket = activitiesByReviewCache.get(row.reviewId);
          if (bucket) bucket.push(row);
        }
      }
      const out = new Map<string, Activity[]>();
      for (const id of reviewIds) {
        out.set(id, activitiesByReviewCache.get(id) ?? []);
      }
      return out;
    },
  };
}
