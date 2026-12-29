/**
 * 接口测试里建立与调整评审的步骤。一个评审任务对应一个评审：在项目集的任务树上增加评审任务，评审同时建立；
 * 参加的项目就是任务里没有移出的项目；评审随评审任务废弃。这里把这几步按原来「新建评审、设定项目、废弃评审」
 * 的说法包起来，响应与评审详情相同。
 */
import type { ApiHarness, ApiResponse } from './api-harness.ts';
import { SEED_PROJECT_SET1_ID } from './seed.ts';

export interface ReviewDraft {
  title: string;
  kindCode: string;
  projectIds?: string[];
  /** 选用的评分模型基线：初始基线或已冻结的评审基线 */
  baselineId?: string | null;
  /** 选用的评审模型；不填时沿用评审任务的（任务模板的默认评审模型） */
  reviewModelId?: string | null;
  /** 沿用往次评审已冻结的评审基线 */
  derivedFromReviewId?: string | null;
  materials?: unknown[];
  /** 不填时取第一个项目所在的项目集，没有项目时取种子项目集 */
  projectSetId?: string;
}

async function projectSetOf(api: ApiHarness, token: string, draft: ReviewDraft): Promise<string> {
  if (draft.projectSetId) return draft.projectSetId;
  const first = draft.projectIds?.[0];
  if (!first) return SEED_PROJECT_SET1_ID;
  const res = await api.call(token, 'GET', `/projects/${first}`);
  return res.json.data?.project?.projectSetId ?? SEED_PROJECT_SET1_ID;
}

const tree = (api: ApiHarness, token: string, setId: string) =>
  api.call(token, 'GET', `/project-sets/${setId}/tasks`);

/** 在项目集里增加评审任务（评审同时建立），移出不参加的项目，再选评分模型与材料；返回评审详情 */
export async function createReview(
  api: ApiHarness,
  token: string,
  draft: ReviewDraft,
): Promise<ApiResponse> {
  const setId = await projectSetOf(api, token, draft);
  const before = await tree(api, token, setId);
  if (before.status !== 200) return before;
  const tasks = before.json.data.tasks as Array<{
    id: string;
    templateCode: string;
    parentId: string | null;
  }>;
  let parentId = tasks.find((t) => t.templateCode === draft.kindCode)?.parentId ?? null;
  if (!parentId) {
    const templates = await api.call(token, 'GET', '/task-templates');
    const tpl = (templates.json.data?.templates ?? []).find((t: any) => t.code === draft.kindCode);
    parentId = tasks.find((t) => t.templateCode === tpl?.parentCode)?.id ?? null;
  }
  const added = await api.call(token, 'POST', `/project-sets/${setId}/tasks`, {
    templateCode: draft.kindCode,
    ...(parentId ? { parentId } : {}),
    name: draft.title,
  });
  if (added.status !== 200) return added;
  const taskId = added.json.data.id as string;
  const after = await tree(api, token, setId);
  const reviewId = after.json.data.reviews[taskId]?.id as string;
  const keep = new Set(draft.projectIds ?? []);
  for (const row of after.json.data.taskItems as Array<{ taskId: string; projectId: string }>) {
    if (row.taskId !== taskId || keep.has(row.projectId)) continue;
    const res = await api.call(
      token,
      'POST',
      `/project-sets/${setId}/tasks/${taskId}/projects/${row.projectId}/remove`,
      { reason: '不参加这个评审' },
    );
    if (res.status !== 200) return res;
  }
  let baselineId = draft.baselineId ?? null;
  if (draft.derivedFromReviewId) {
    const source = await api.call(token, 'GET', `/reviews/${draft.derivedFromReviewId}`);
    if (source.status !== 200) return source;
    baselineId = source.json.data.rubricMeta?.baselineId ?? null;
  }
  if (baselineId || draft.materials || draft.reviewModelId !== undefined) {
    const patched = await api.call(token, 'PATCH', `/reviews/${reviewId}`, {
      ...(baselineId ? { baselineId } : {}),
      ...(draft.reviewModelId !== undefined ? { reviewModelId: draft.reviewModelId } : {}),
      ...(draft.materials ? { materials: draft.materials } : {}),
    });
    if (patched.status !== 200) return patched;
  }
  return api.call(token, 'GET', `/reviews/${reviewId}`);
}

/** 新增一个决定性的评审模型（测试用），返回编号：次数与各次分数上限按给的，能撤回，按评分结果确认 */
export async function createDecisiveReviewModel(
  api: ApiHarness,
  token: string,
  rule: {
    name: string;
    maxRounds: number;
    scoreCaps?: Array<number | null>;
    allowRevoke?: boolean;
  },
): Promise<string> {
  const res = await api.call(token, 'POST', '/review-models', {
    name: rule.name,
    nature: 'DECISIVE',
    reviewMode: 'FORMAL_MEETING',
    maxRounds: rule.maxRounds,
    scoreCaps: rule.scoreCaps ?? [],
    allowRevoke: rule.allowRevoke ?? true,
    confirmBasis: 'SCORE_RESULT',
    description: null,
  });
  if (res.status !== 200) throw new Error(`新增评审模型失败：${JSON.stringify(res.json)}`);
  return res.json.data.id as string;
}

/** 评审所属的评审任务；读不到评审时返回那次响应 */
export async function reviewTaskOf(
  api: ApiHarness,
  token: string,
  reviewId: string,
): Promise<{ id: string; projectSetId: string } | ApiResponse> {
  const res = await api.call(token, 'GET', `/reviews/${reviewId}`);
  if (res.status !== 200) return res;
  return res.json.data.task as { id: string; projectSetId: string };
}

const isResponse = (x: unknown): x is ApiResponse =>
  typeof x === 'object' && x !== null && 'status' in x && 'json' in x;

/**
 * 设定参加评审的项目：在评审任务上移出不在清单里的项目、放回清单里已移出的项目；
 * 清单里有不在任务里的项目时报 400。返回评审详情与加入、移出的个数。
 */
export async function setReviewProjects(
  api: ApiHarness,
  token: string,
  reviewId: string,
  projectIds: string[],
): Promise<ApiResponse> {
  const task = await reviewTaskOf(api, token, reviewId);
  if (isResponse(task)) return task;
  const t = await tree(api, token, task.projectSetId);
  if (t.status !== 200) return t;
  const rows = (
    t.json.data.taskItems as Array<{ taskId: string; projectId: string; removedAt: string | null }>
  ).filter((r) => r.taskId === task.id);
  const target = new Set(projectIds);
  if (projectIds.some((id) => !rows.some((r) => r.projectId === id))) {
    return {
      status: 400,
      json: { code: 'VALIDATION_ERROR', message: '项目不在评审任务里', data: null, traceId: '' },
    };
  }
  let added = 0;
  let removed = 0;
  const base = `/project-sets/${task.projectSetId}/tasks/${task.id}/projects`;
  for (const r of rows) {
    if (target.has(r.projectId) && r.removedAt) {
      const res = await api.call(token, 'POST', `${base}/${r.projectId}/restore`);
      if (res.status !== 200) return res;
      added++;
    } else if (!target.has(r.projectId) && !r.removedAt) {
      const res = await api.call(token, 'POST', `${base}/${r.projectId}/remove`, {
        reason: '不参加这个评审',
      });
      if (res.status !== 200) return res;
      removed++;
    }
  }
  const detail = await api.call(token, 'GET', `/reviews/${reviewId}`);
  return {
    status: detail.status,
    json: { ...detail.json, data: { ...detail.json.data, added, removed } },
  };
}

/** 废弃评审：废弃它的评审任务（评审须筹备中）；成功时 200 */
export async function discardReview(
  api: ApiHarness,
  token: string,
  reviewId: string,
  reason: string,
): Promise<ApiResponse> {
  const task = await reviewTaskOf(api, token, reviewId);
  if (isResponse(task)) return task;
  return api.call(token, 'POST', `/project-sets/${task.projectSetId}/tasks/${task.id}/discard`, {
    reason,
  });
}
