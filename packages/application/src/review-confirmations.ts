/**
 * 评审确认（DOC-02 §8.3 confirmReview）：每一次出分后，业务管理员按评审规则的确认依据确认这一次的结果。
 * 确认后项目人员收到通知、才看到这一次的结果与意见；决定性评审确认通过后项目进入下一个环节（推出）。
 * 评审项有结论（通过或次数用尽）的一次确认后，本项目在评审任务上的那一份随之完成。
 */
import { DomainError } from '../../domain/src/common/errors.ts';
import type { Material } from '../../domain/src/materials/materials.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { Activity } from '../../domain/src/research/types.ts';
import { planReviewConfirmation } from '../../domain/src/review/confirm.ts';
import type {
  Review,
  ReviewExecution,
  ReviewExecutionSummary,
} from '../../domain/src/review/types.ts';
import { assertProjectMaterials, type Confirmation } from '../../domain/src/tasks/confirmations.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { emitWorkflowFact } from './workflow-fact.ts';
import { loadItemRule } from './review-rule.ts';
import { loadReview, uniqueIds } from './review-shared.ts';
import { lockActivityChain, lockExecutionChain } from './reviews/locks.ts';

const nowIso = () => new Date().toISOString();

/** 适用条件为签字材料的材料：选这些材料的资料才算签字材料 */
export async function signedKindCodes(repos: RepositoryBundle): Promise<Set<string>> {
  const kinds = await repos.materialKinds.listMaterialKinds();
  return new Set(kinds.filter((k) => k.condition === 'SIGNED_MATERIAL').map((k) => k.code));
}

/** 读出请求里选的资料，并核对都属于本项目 */
export async function loadProjectMaterials(
  repos: RepositoryBundle,
  projectId: string,
  ids: readonly string[],
): Promise<Material[]> {
  const found = (await Promise.all(ids.map((id) => repos.materials.findMaterial(id)))).filter(
    (m): m is Material => !!m,
  );
  assertProjectMaterials(projectId, ids, found);
  return found;
}

/**
 * 确认时要用的：评审规则的确认依据，与本项目可以选作依据的资料（各份的最新版本，标出签字材料）。
 * 只给组织评审的人。
 */
export async function confirmationOptions(
  repos: RepositoryBundle,
  activity: Pick<Activity, 'projectId' | 'reviewId'>,
) {
  const review = activity.reviewId
    ? await repos.reviews.findReviewById(activity.reviewId)
    : undefined;
  const [rule, all, signed, kinds] = await Promise.all([
    loadItemRule(repos, review),
    repos.materials.listProjectMaterials(activity.projectId),
    signedKindCodes(repos),
    repos.materialKinds.listMaterialKinds(),
  ]);
  const kindNames = new Map(kinds.map((k) => [k.code, k.name]));
  const latest = new Map<string, Material>();
  for (const m of all) {
    const cur = latest.get(m.seriesId);
    if (!cur || m.versionNo > cur.versionNo) latest.set(m.seriesId, m);
  }
  return {
    confirmBasis: rule.confirmBasis,
    materials: [...latest.values()].map((m) => ({
      id: m.id,
      title: m.title,
      kindCode: m.materialKindCode,
      kindName: kindNames.get(m.materialKindCode) ?? m.materialKindCode,
      versionNo: m.versionNo,
      signed: signed.has(m.materialKindCode),
    })),
  };
}

/** 由执行节点自持的确认列组装评审确认对象；未确认返回 null */
export function executionConfirmationOf(
  exec: ReviewExecutionSummary,
  projectId = '',
): Confirmation | null {
  if (!exec.confirmedAt) return null;
  return {
    id: exec.id,
    kind: 'REVIEW_RESULT',
    targetType: 'REVIEW_ROUND',
    targetId: exec.id,
    projectId: projectId || null,
    result: exec.outcome ?? 'PASSED',
    basis: exec.confirmBasis ?? 'SCORE_RESULT',
    materials: exec.confirmMaterials ?? [],
    note: exec.confirmNote ?? null,
    supersedesId: null,
    registeredBy: exec.confirmedBy ?? '',
    registeredAt: exec.confirmedAt,
  };
}

/** 已确认的执行节点：confirmedAt 非空即已确认 */
export function confirmedExecutionIds(
  executions: readonly Pick<ReviewExecutionSummary, 'id' | 'confirmedAt'>[],
): Set<string> {
  return new Set(executions.filter((e) => Boolean(e.confirmedAt)).map((e) => e.id));
}

/** 这些执行节点各自的有效确认 */
export function validConfirmationsByExecution(
  executions: readonly ReviewExecutionSummary[],
): Map<string, Confirmation> {
  const out = new Map<string, Confirmation>();
  for (const e of executions) {
    const conf = executionConfirmationOf(e);
    if (conf) out.set(e.id, conf);
  }
  return out;
}

/** 确认之后：通知项目人员（更正不再通知），评审项有结论的完成本项目在评审任务上的那一份，写审计 */
async function afterRoundConfirmed(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  row: Confirmation,
  exec: ReviewExecution,
  activity: Activity,
  review: Review | undefined,
) {
  const project = await tx.projects.findProjectById(activity.projectId);
  if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');
  const outcomeText = row.result === 'PASSED' ? '通过' : '未通过';
  let taskItemCompleted = false;
  const concluded = activity.status === 'PASSED' || activity.status === 'FAILED_FINAL';
  if (concluded && activity.currentExecutionId === exec.id && review?.taskId) {
    const task = await tx.tasks.findTask(review.taskId);
    const item = task
      ? (await tx.tasks.listTaskItems(task.projectSetId)).find(
          (i) => i.taskId === task.id && i.projectId === project.id,
        )
      : undefined;
    if (task && item && !item.completedAt && !item.removedAt) {
      await tx.tasks.updateTaskItem(task.id, project.id, {
        completedAt: row.registeredAt,
        completedBy: ctx.actor.id,
      });
      if (!task.startedAt) await tx.tasks.setTaskStartedAt(task.id, row.registeredAt);
      taskItemCompleted = true;
    }
  }
  const memberIds = !row.supersedesId ? await tx.projects.getProjectMemberIds(project.id) : [];
  await emitWorkflowFact(tx, ctx, {
    ontologyAction: 'confirmReview',
    objectType: 'ReviewRound',
    objectId: exec.id,
    action: row.supersedesId ? 'REVIEW_CONFIRMATION_CORRECTED' : 'REVIEW_CONFIRMED',
    targetType: 'REVIEW_EXECUTION',
    coordinates: {
      projectSetId: project.projectSetId,
      projectId: project.id,
      taskId: review?.taskId ?? null,
    },
    reason: row.note ?? null,
    publicFact: {
      projectId: project.id,
      activityId: activity.id,
      basis: row.basis,
      materials: row.materials,
      taskItemCompleted,
    },
    sensitiveFact: {
      confirmationId: row.id,
      result: row.result,
      supersedesId: row.supersedesId,
    },
    notify:
      memberIds.length > 0
        ? {
            eventType: 'REVIEW_ROUND_CONFIRMED',
            recipientIds: memberIds,
            includeActor: true,
            category: 'EXECUTION_COMPLETED',
            title: `评审结果已确认：${project.name} · ${activity.title}（第 ${exec.depth} 次，${outcomeText}）`,
            content: '可以查看这一次的结论与专家意见',
            targetUrl: `/executions/${exec.id}/result`,
            refEntityId: exec.id,
          }
        : undefined,
  });
}

async function confirmLocked(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  locked: { exec: ReviewExecution; activity: Activity; review: Review | undefined },
  input: { materialIds: string[]; note?: unknown; supersedesId?: string | null },
): Promise<Confirmation> {
  const { exec, activity, review } = locked;
  const [rule, materials, signed] = await Promise.all([
    loadItemRule(tx, review),
    loadProjectMaterials(tx, activity.projectId, input.materialIds),
    signedKindCodes(tx),
  ]);
  const prev = executionConfirmationOf(exec, activity.projectId);
  const existing = prev ? [prev] : [];
  const plan = planReviewConfirmation({
    execution: exec,
    rule,
    projectId: activity.projectId,
    existing,
    supersedesId: input.supersedesId,
    materials,
    signedKindCodes: signed,
    note: input.note,
  });
  const now = nowIso();
  const row: Confirmation = {
    ...plan,
    id: exec.id,
    registeredBy: ctx.actor.id,
    registeredAt: now,
  };
  await tx.executions.confirmExecution(exec.id, {
    confirmBasis: plan.basis ?? 'SCORE_RESULT',
    confirmMaterials: plan.materials,
    confirmNote: plan.note,
    confirmedBy: ctx.actor.id,
    confirmedAt: now,
  });
  await afterRoundConfirmed(tx, ctx, row, exec, activity, review);
  return row;
}

/** 确认一次评审的结果，或更正原来的确认（换依据资料或说明） */
export async function confirmReviewRound(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'confirmReviewRound'> },
) {
  const body = input.body;
  const confirmation = await ctx.repos.runInTx(async (tx) => {
    const locked = await lockExecutionChain(tx, String(input.execId));
    return confirmLocked(tx, ctx, locked, {
      materialIds: uniqueIds(body.materialIds),
      note: body.note,
      supersedesId: body.supersedesId ?? null,
    });
  });
  return { confirmation };
}

/**
 * 一次确认整个评审：按评分结果确认的评审，把各项目最后一次已出分、还没有确认的结果都确认。
 * 按签字材料确认的评审要逐个项目选签字材料，不能一次确认。
 */
export async function confirmReviewAll(ctx: UseCaseContext, input: { reviewId: string }) {
  const review = await loadReview(ctx.repos, String(input.reviewId));
  const rule = await loadItemRule(ctx.repos, review);
  if (rule.confirmBasis === 'SIGNED_MATERIAL') {
    throw new DomainError('VALIDATION_ERROR', '这个评审按签字材料确认，请逐个项目选签字材料后确认');
  }
  const items = await ctx.repos.activities.listActivitiesByReview(review.id);
  const confirmed = await ctx.repos.runInTx(async (tx) => {
    const out: Confirmation[] = [];
    for (const item of items) {
      const { activity, review: lockedReview } = await lockActivityChain(tx, item.id);
      if (!activity.currentExecutionId) continue;
      const exec = await tx.executions.findExecutionByIdForUpdate(activity.currentExecutionId);
      if (!exec || exec.isRevoked || exec.lifecycleStatus !== 'COMPLETED') continue;
      if (exec.confirmedAt) continue;
      out.push(
        await confirmLocked(tx, ctx, { exec, activity, review: lockedReview }, { materialIds: [] }),
      );
    }
    return out;
  });
  return { confirmedCount: confirmed.length, confirmations: confirmed };
}
