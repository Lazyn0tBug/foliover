/**
 * 筹备中的评审执行：修改材料、评分模型与分数上限，以及开始评审（开始前按任务同步专家名单）。
 */
import crypto from 'node:crypto';
import { assertCanStartExecution } from '../../../domain/src/review/execution/start.ts';
import { assertObjectiveDataComplete } from '../../../domain/src/review/objective.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { UserRecord } from '../../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../../domain/src/ports/repository-context.ts';
import {
  assertExecutionKeepsReviewRubric,
  assertReviewNotClosed,
} from '../../../domain/src/review/reviews.ts';
import { validateMaterialRefs } from '../../../domain/src/research/actions.ts';
import type { MaterialRef } from '../../../domain/src/research/types.ts';
import { HybridRubricSchema, type HybridRubricSchemaDTO } from '../../../rubric-core/src/index.ts';
import type { UseCaseContext, ReqBody } from '../context.ts';
import { publishDomainEvent } from '../domain-events.ts';
import { assertNoManualExperts } from './create.ts';
import { resolveItemExpertIds } from '../assignments/review-tasks.ts';
import { attachExecutionToSchedule } from '../review-sessions.ts';
import { findItemReview, lockExecutionChain } from '../reviews/locks.ts';
import { markReviewStarted } from '../reviews/lifecycle.ts';
import { requireReviewRuleForStart } from '../review-rule.ts';
import { assertReviewBizAdminNoConflict } from '../role-conflicts.ts';
import { scoreCapOfRound } from '../../../domain/src/review/review-rules.ts';
import { recomputeExecutionObjective } from '../objective.ts';
import {
  assertBaselineSelectable,
  assertReviewRubricReady,
} from '../../../domain/src/review/rubric-model.ts';
import { actorRoleOf } from '../../../domain/src/common/permissions.ts';

export async function updateExecution(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'updateExecution'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const body = input.body;
  assertNoManualExperts(body.expertUserIds);

  const updatedResult = await repos.runInTx(async (tx) => {
    const { exec, activity } = await lockExecutionChain(tx, execId);
    if (exec.isRevoked || exec.lifecycleStatus !== 'PREPARING') {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        '仅处于「筹备中 (PREPARING)」的执行节点可调整配置',
      );
    }

    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');
    const review = await findItemReview(tx, activity);
    if (review) {
      assertReviewNotClosed(review);
      const reviewBaseline = await tx.rubrics.findReviewBaseline(review.id);
      assertExecutionKeepsReviewRubric(reviewBaseline?.id ?? null, {
        baselineId: body.baselineId,
        rubricSnapshot: body.rubricSnapshot,
      });
    }

    let nextBaselineId = exec.rubricBaselineId ?? null;
    let nextRubricSnapshot: HybridRubricSchemaDTO | undefined;
    let nextSopSnapshot: string | undefined =
      typeof body.sopSnapshot === 'string' ? body.sopSnapshot : undefined;

    if (body.baselineId !== undefined) {
      if (body.baselineId === null) {
        nextBaselineId = null;
      } else {
        const baseline = await tx.rubrics.findBaselineById(String(body.baselineId).trim());
        if (!baseline) throw new DomainError('NOT_FOUND', '指定的评分模型基线不存在');
        // 评审项不会走到这里（上面已要求与评审基线一致且不改）；其他活动只能选可选用的基线。
        if (!review) assertBaselineSelectable(baseline);
        nextBaselineId = baseline.id;
        nextRubricSnapshot = baseline.schemaJson;
        if (nextSopSnapshot === undefined) nextSopSnapshot = baseline.sopMarkdown;
      }
    }

    if (body.rubricSnapshot !== undefined) {
      const check = HybridRubricSchema.safeParse(body.rubricSnapshot);
      if (!check.valid || !check.data) {
        throw new DomainError('VALIDATION_ERROR', `评分模型快照无效：${check.errors.join('；')}`);
      }
      nextRubricSnapshot = check.data;
    }

    const nextMaterials: MaterialRef[] | undefined =
      body.materialsSnapshot !== undefined
        ? validateMaterialRefs(body.materialsSnapshot)
        : undefined;

    await tx.executions.updatePreparingExecution(execId, {
      rubricBaselineId: nextBaselineId,
      rubricSnapshot: nextRubricSnapshot,
      sopSnapshot: nextSopSnapshot,
      materialsSnapshot: nextMaterials,
    });

    // 评分模型快照更换时，按新快照重算已录入的客观数据，清除不再适用的项。
    const clearedObjectiveItemIds =
      nextRubricSnapshot !== undefined
        ? await recomputeExecutionObjective(tx, execId, nextRubricSnapshot)
        : [];

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'EXECUTION_UPDATED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      diffSnapshot: {
        baselineId: nextBaselineId,
        ...(clearedObjectiveItemIds.length > 0 ? { clearedObjectiveItemIds } : {}),
      },
      clientIp: clientIp,
    });

    const updated = await tx.executions.findExecutionById(execId);
    const experts = await tx.executions.listExecutionAssignmentsWithUsers(execId);
    return { execution: updated!, experts, clearedObjectiveItemIds };
  });

  return updatedResult;
}

export async function startExecution(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);

  const started = await repos.runInTx(async (tx) => {
    // 先锁评审：与评分模型修改、改选、废弃评审的加锁顺序一致。
    const { exec, activity } = await lockExecutionChain(tx, execId);
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');
    const dependencyActivity = activity.dependsOnActivityId
      ? await tx.activities.findActivityById(activity.dependsOnActivityId)
      : undefined;

    const review = await findItemReview(tx, activity);
    if (review) {
      assertReviewNotClosed(review);
      await assertReviewBizAdminNoConflict(tx, actor, review);
      await syncPreparingExpertsFromTasks(tx, {
        execution: exec,
        reviewId: review.id,
        projectId: project.id,
        actorId: actor.id,
      });
    }

    const assignments = await tx.executions.listExecutionAssignments(execId);
    const experts: UserRecord[] = [];
    for (const a of assignments.filter((x) => x.status === 'ASSIGNED')) {
      const u = await tx.users.findUserById(a.userId);
      if (u) experts.push(u);
    }
    if (review && experts.length === 0) {
      throw new DomainError(
        'EXECUTION_NOT_READY',
        '该项目尚未分派专家，请先在评审中分派任务后再开评',
        409,
      );
    }
    // 评审的评分模型须已确认当前内容，且公式没有错误。
    if (review) {
      assertReviewRubricReady(review, await tx.rubrics.findReviewBaseline(review.id));
    }

    // 本次的分数上限与组织方式按评审规则确定（第一次开评即按此刻的评审模型记下规则）。
    const rule = await requireReviewRuleForStart(tx, review);
    const validSchema = assertCanStartExecution({
      project,
      activity,
      dependencyActivity,
      execution: exec,
      experts,
      projectMemberIds: new Set(await tx.projects.getProjectMemberIds(project.id)),
      reviewMode: rule.reviewMode,
      organizerId: review?.createdBy ?? null,
    });
    // 客观数据是专家评审的依据，开评前须全部录完；开评后冻结。
    assertObjectiveDataComplete(
      validSchema,
      await tx.executions.listExecutionObjectiveValues(execId),
    );

    await tx.executions.updatePreparingExecution(execId, {
      scoreCap: scoreCapOfRound(rule, exec.depth),
    });
    await tx.executions.startExecution(execId, {
      rubricSnapshot: validSchema,
      sopSnapshot: exec.sopSnapshot,
      materialsSnapshot: exec.materialsSnapshot,
    });
    // 评审项须已排进一场评审会，开评的这一次记到那条日程上。
    if (review) await attachExecutionToSchedule(tx, activity.id, execId, new Date().toISOString());
    await markReviewStarted(tx, activity, ctx);

    await publishDomainEvent(tx, {
      type: 'REVIEW_SCORING_STARTED',
      notification: {
        recipientIds: experts.map((exp) => exp.id),
        category: 'TODO_SCORE',
        title: `待打分：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
        content: '评审已正式启动，请核对材料与评分标准并完成独立打分。',
        targetUrl: `/executions/${execId}/score`,
        refEntityId: execId,
      },
    });

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'EXECUTION_STARTED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      diffSnapshot: {
        activityId: activity.id,
        depth: exec.depth,
        expertCount: experts.length,
      },
      clientIp: clientIp,
    });

    return (await tx.executions.findExecutionById(execId))!;
  });

  return started;
}

/**
 * 筹备中的执行在开评前按任务刷新专家：筹备之后才分派或调整任务的，开评时以任务为准。
 * 首次开评记为来自任务（TASK），再评记为沿用（CARRY_OVER）。
 */
async function syncPreparingExpertsFromTasks(
  tx: RepositoryBundle,
  params: {
    execution: { id: string; depth: number; lifecycleStatus: string; isRevoked: boolean };
    reviewId: string;
    projectId: string;
    actorId: string;
  },
): Promise<void> {
  const { execution, reviewId, projectId, actorId } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'PREPARING') return;
  const taskExpertIds = await resolveItemExpertIds(tx, reviewId, projectId);
  const current = (await tx.executions.listExecutionAssignments(execution.id))
    .filter((a) => a.status === 'ASSIGNED')
    .map((a) => a.userId);
  const same =
    current.length === taskExpertIds.length && taskExpertIds.every((id) => current.includes(id));
  if (same) return;
  await tx.executions.updatePreparingExecution(execution.id, {
    experts: taskExpertIds.map((userId) => ({
      id: crypto.randomUUID(),
      userId,
      assignMode: execution.depth === 1 ? 'TASK' : 'CARRY_OVER',
      assignedBy: actorId,
    })),
  });
}
