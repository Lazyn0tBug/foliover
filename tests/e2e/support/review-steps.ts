/**
 * 端到端测试的评审流程步骤：为专家生成打分并提交、按给定专家分派任务、取评分模型修改锁、
 * 确认评分模型、改再评规则、经评审任务建评审与评审项。
 */
import { expect } from 'bun:test';
import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  ItemScoreDTO,
} from '../../../packages/rubric-core/src/hybrid-types.ts';
import type { CookieHttpClient } from './http-client.ts';

/**
 * Deterministically builds valid heterogeneous SubmissionResponsesDTO for any HybridRubricSchemaDTO:
 * - SCORE items sum cleanly to `targetTotal` in steps of `rubric.scoreStep`
 * - PASS_FAIL items respect `passFailOverride` or `defaultPass`
 * - THRESHOLD items respect `thresholdOverride` or passing threshold value
 * - TEXT items fill non-empty qualitative opinions
 */
/**
 * 按 3.0 评分模型为一位专家生成打分：非加分的计分项凑出 targetTotal（默认满分的 90%），
 * 加分项给 0，通过项默认通过，意见项填写意见；客观项不由专家填写，跳过。
 */
export function buildExpertScoreForRubric(
  rubric: HybridRubricSchemaDTO,
  opts: {
    targetTotal?: number;
    defaultPass?: boolean;
    passFailOverrides?: Record<string, boolean>;
  } = {},
): Pick<ExpertScoreDTO, 'items'> {
  const step = rubric.scoreStep || 0.5;
  const scoreItems: Array<{
    itemId: string;
    title: string;
    maxScore: number;
    ratio: number;
    units: number;
    maxUnits: number;
  }> = [];
  let totalMaxScore = 0;

  for (const dim of rubric.dimensions) {
    for (const it of dim.items) {
      if (it.scoring.method === 'EXPERT_SCORE' && !it.bonus) {
        const ms = it.scoring.maxScore;
        totalMaxScore += ms;
        scoreItems.push({
          itemId: it.itemId,
          title: it.title,
          maxScore: ms,
          ratio: it.scoring.requireCommentBelowRatio ?? 0.8,
          units: 0,
          maxUnits: Math.round(ms / step),
        });
      }
    }
  }

  const targetScore = Math.min(totalMaxScore, Math.max(0, opts.targetTotal ?? totalMaxScore * 0.9));
  const targetUnits = Math.round(targetScore / step);
  const totalMaxUnits = Math.max(1, Math.round(totalMaxScore / step));

  let assigned = 0;
  for (const si of scoreItems) {
    const share = Math.min(si.maxUnits, Math.floor((targetUnits * si.maxUnits) / totalMaxUnits));
    si.units = share;
    assigned += share;
  }
  let idx = 0;
  while (assigned < targetUnits && scoreItems.length > 0 && idx < scoreItems.length * 400) {
    const si = scoreItems[idx % scoreItems.length];
    if (si.units < si.maxUnits) {
      si.units += 1;
      assigned += 1;
    }
    idx++;
  }
  while (assigned > targetUnits && scoreItems.length > 0 && idx < scoreItems.length * 400) {
    const si = scoreItems[idx % scoreItems.length];
    if (si.units > 0) {
      si.units -= 1;
      assigned -= 1;
    }
    idx++;
  }

  const scoreById = new Map(scoreItems.map((s) => [s.itemId, s] as const));
  const items: ItemScoreDTO[] = [];

  for (const dim of rubric.dimensions) {
    for (const it of dim.items) {
      const m = it.scoring;
      if (m.method === 'EXPERT_SCORE') {
        if (it.bonus) {
          items.push({ itemId: it.itemId, score: 0, comment: '本轮不加分。' });
          continue;
        }
        const s = scoreById.get(it.itemId)!;
        const val = Number((s.units * step).toFixed(2));
        const needsComment = val < s.maxScore * s.ratio;
        items.push({
          itemId: it.itemId,
          score: val,
          comment: needsComment
            ? `E2E 扣分整改意见：${it.title}需补充量化佐证`
            : '设计方案清晰可行。',
        });
      } else if (m.method === 'EXPERT_PASS') {
        const passed = opts.passFailOverrides?.[it.itemId] ?? opts.defaultPass ?? true;
        items.push({
          itemId: it.itemId,
          passed,
          comment: passed ? '红线核查通过。' : `E2E 不通过说明：${it.title}未达标`,
        });
      } else if (m.method === 'EXPERT_COMMENT') {
        items.push({
          itemId: it.itemId,
          comment: `E2E 定性建议（${it.title}）：建议补充灰度回滚观测指标。`,
        });
      }
      // OBJECTIVE：由录入人录入，专家不填
    }
  }

  return { items };
}

// 评审项经「评审」创建（每个评审一项），材料与依赖再经 PATCH /activities 设置
/** 生成分派预案并原样确认：候选人即给定专家，每个项目的人数等于专家数。 */
export async function dispatchReviewTasks(
  client: CookieHttpClient,
  reviewId: string,
  experts: string[],
  expertGroupId = '88888888-8888-4888-8888-888888888801',
): Promise<void> {
  const preview = await client.json<any>('/api/v1/tasks/dispatch/preview', {
    jsonBody: {
      sourceRef: { type: 'REVIEW', id: reviewId },
      expertGroupId,
      candidateUserIds: experts,
      params: { expertsPerProject: experts.length, maxProjectsPerExpert: null },
    },
  });
  expect(preview.status).toBe(200);
  expect(preview.body.data.unfilledProjectIds).toEqual([]);
  const plan = preview.body.data;
  const confirm = await client.json('/api/v1/tasks/dispatch/confirm', {
    jsonBody: {
      plan: {
        sourceRef: plan.sourceRef,
        expertGroupId,
        params: plan.params,
        projectIds: plan.projectIds,
        tasks: plan.tasks.map((t: any) => ({
          assigneeUserId: t.assigneeUserId,
          projectIds: t.projectIds,
        })),
      },
    },
  });
  expect(confirm.status).toBe(200);
}

/** 读评审的评分模型：评审基线及其修订号（保存与确认都带修订号） */
export async function openReviewRubric(client: CookieHttpClient, reviewId: string): Promise<any> {
  const opened = await client.json<any>(`/api/v1/reviews/${reviewId}/rubric`, { method: 'GET' });
  expect(opened.status).toBe(200);
  expect(opened.body.data.baseline).toBeTruthy();
  return opened.body.data;
}

/** 开评前须由业务管理员确认评审基线的当前修订 */
export async function confirmReviewRubric(
  client: CookieHttpClient,
  reviewId: string,
): Promise<void> {
  const view = await openReviewRubric(client, reviewId);
  const confirmed = await client.json<any>(`/api/v1/reviews/${reviewId}/rubric/confirm`, {
    method: 'POST',
    jsonBody: { revision: view.baseline.revision },
  });
  expect(confirmed.status).toBe(200);
}

let ruleSeq = 0;

/**
 * 评审按所选评审模型进行：新增一个决定性的评审模型（次数与各次分数上限按给的），
 * 选给这个评审（同步到评审任务）。
 */
export async function useReviewRule(
  client: CookieHttpClient,
  reviewId: string,
  rule: {
    maxRounds: number;
    scoreCaps: Array<number | null>;
    reviewMode?: 'EXPERT_GROUP' | 'FORMAL_MEETING';
  },
): Promise<string> {
  ruleSeq += 1;
  const model = await client.json<any>('/api/v1/review-models', {
    jsonBody: {
      name: `E2E 评审模型 ${ruleSeq}`,
      nature: 'DECISIVE',
      reviewMode: rule.reviewMode ?? 'FORMAL_MEETING',
      maxRounds: rule.maxRounds,
      scoreCaps: rule.scoreCaps,
      confirmBasis: 'SCORE_RESULT',
      description: null,
    },
  });
  expect(model.status).toBe(200);
  const id = model.body.data.id as string;
  const patched = await client.json(`/api/v1/reviews/${reviewId}`, {
    method: 'PATCH',
    jsonBody: { reviewModelId: id },
  });
  expect(patched.status).toBe(200);
  return id;
}

/**
 * 建立评审：一个评审任务对应一个评审，在项目所在项目集的任务树上增加评审任务，评审同时建立；
 * 不参加的项目从任务里移出，再选用评分模型基线。返回评审详情，与原来新建评审的响应一样。
 */
export async function createReviewViaTask(
  client: CookieHttpClient,
  input: {
    title: string;
    kindCode: string;
    projectIds: string[];
    baselineId?: string;
    /** 沿用往次评审已冻结的评审基线，即派生自那次评审 */
    derivedFromReviewId?: string;
  },
): Promise<{ status: number; body: { data: any } }> {
  const project = await client.json<any>(`/api/v1/projects/${input.projectIds[0]}`);
  expect(project.status).toBe(200);
  const setId = project.body.data.project.projectSetId as string;
  const tree = await client.json<any>(`/api/v1/project-sets/${setId}/tasks`);
  expect(tree.status).toBe(200);
  const sameKind = (tree.body.data.tasks as any[]).find((t) => t.templateCode === input.kindCode);
  const added = await client.json<any>(`/api/v1/project-sets/${setId}/tasks`, {
    jsonBody: {
      templateCode: input.kindCode,
      ...(sameKind?.parentId ? { parentId: sameKind.parentId } : {}),
      name: input.title,
    },
  });
  if (added.status !== 200) return added;
  const taskId = added.body.data.id as string;
  const after = await client.json<any>(`/api/v1/project-sets/${setId}/tasks`);
  const reviewId = after.body.data.reviews[taskId].id as string;
  for (const row of after.body.data.taskItems as any[]) {
    if (row.taskId !== taskId || input.projectIds.includes(row.projectId)) continue;
    const removed = await client.json(
      `/api/v1/project-sets/${setId}/tasks/${taskId}/projects/${row.projectId}/remove`,
      { jsonBody: { reason: '不参加这个评审' } },
    );
    expect(removed.status).toBe(200);
  }
  let baselineId = input.baselineId;
  if (input.derivedFromReviewId) {
    const source = await client.json<any>(`/api/v1/reviews/${input.derivedFromReviewId}`);
    baselineId = source.body.data.rubricMeta?.baselineId;
  }
  if (baselineId) {
    const patched = await client.json(`/api/v1/reviews/${reviewId}`, {
      method: 'PATCH',
      jsonBody: { baselineId },
    });
    if (patched.status !== 200) return patched;
  }
  return client.json<any>(`/api/v1/reviews/${reviewId}`);
}

export async function createReviewItem(
  client: CookieHttpClient,
  input: {
    title: string;
    kindCode: string;
    projectId: string;
    /** 选用的基线：初始基线或已冻结的评审基线 */
    baselineId: string;
    /** 评审规则：次数与各次分数上限（为评审新增一个评审模型） */
    rule: {
      maxRounds: number;
      scoreCaps: Array<number | null>;
      reviewMode?: 'EXPERT_GROUP' | 'FORMAL_MEETING';
    };
    materials?: unknown[];
    dependsOnActivityId?: string;
    /** 评审项的专家来自任务；给出时按这些专家分派（每个项目全部入选）。 */
    experts?: string[];
  },
): Promise<string> {
  const created = await createReviewViaTask(client, {
    title: input.title,
    kindCode: input.kindCode,
    baselineId: input.baselineId,
    projectIds: [input.projectId],
  });
  expect(created.status).toBe(200);
  const activityId = created.body.data.items[0]!.activity.id;
  const reviewId = (created.body.data as any).review.id as string;
  await useReviewRule(client, reviewId, input.rule);
  await confirmReviewRubric(client, reviewId);
  if (input.experts) {
    await dispatchReviewTasks(client, reviewId, input.experts);
  }
  if (input.materials !== undefined || input.dependsOnActivityId !== undefined) {
    const patched = await client.json(`/api/v1/activities/${activityId}`, {
      method: 'PATCH',
      jsonBody: {
        ...(input.materials !== undefined ? { materials: input.materials } : {}),
        ...(input.dependsOnActivityId !== undefined
          ? { dependsOnActivityId: input.dependsOnActivityId }
          : {}),
      },
    });
    expect(patched.status).toBe(200);
  }
  return activityId;
}

export async function submitHybridScore(
  client: CookieHttpClient,
  execId: string,
  opts: {
    targetTotal?: number;
    defaultPass?: boolean;
    passFailOverrides?: Record<string, boolean>;
    overallComment?: string;
  } = {},
) {
  const me = await client.json<{ execution: { rubricSnapshot: HybridRubricSchemaDTO } }>(
    `/api/v1/executions/${execId}/submissions/me`,
  );
  expect(me.status).toBe(200);
  const built = buildExpertScoreForRubric(me.body.data.execution.rubricSnapshot, opts);
  return client.json(`/api/v1/executions/${execId}/submissions/me/submit`, {
    method: 'POST',
    jsonBody: {
      items: built.items,
      overallComment: opts.overallComment ?? 'E2E 异构评审综合结论完整。',
    },
  });
}

/**
 * 开评某个评审项前把它排进一场评审会（再评另记一场）：已有等待开评的日程就不再排。
 * 传评审项编号或筹备中的那一次的编号；不属于评审的评审项不需要排。
 */
export async function scheduleItem(
  client: CookieHttpClient,
  target: { activityId: string } | { execId: string },
): Promise<void> {
  const res =
    'activityId' in target
      ? await client.json<any>(`/api/v1/activities/${target.activityId}`, { method: 'GET' })
      : await client.json<any>(`/api/v1/executions/${target.execId}`, { method: 'GET' });
  const activity = res.body.data?.activity;
  if (!activity?.reviewId) return;
  const list = await client.json<any>(`/api/v1/reviews/${activity.reviewId}/sessions`, {
    method: 'GET',
  });
  const row = (list.body.data?.activities ?? []).find((a: any) => a.activityId === activity.id);
  if (!row?.schedulable) return;
  const created = await client.json(`/api/v1/reviews/${activity.reviewId}/sessions`, {
    jsonBody: { items: [{ activityId: activity.id }] },
  });
  expect(created.status).toBe(200);
}
