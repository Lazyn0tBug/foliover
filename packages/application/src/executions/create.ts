/**
 * 新建评审执行（首次或重试）：锁定评审链、检查评分模型与专家，写入执行、通知与审计，可选择立即开始。
 * 专家名单只能由任务分派产生，不接受手工指定（assertNoManualExperts）。
 */
import crypto from 'node:crypto';
import { prepareNewExecution } from '../../../domain/src/review/execution/create.ts';
import { assertObjectiveDataComplete } from '../../../domain/src/review/objective.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { UserRecord } from '../../../domain/src/common/types.ts';
import {
  assertExecutionKeepsReviewRubric,
  assertReviewNotClosed,
} from '../../../domain/src/review/reviews.ts';
import type { HybridRubricSchemaDTO } from '../../../rubric-core/src/index.ts';
import { emptyPreparingSchema } from '../review-shared.ts';
import { loadItemRule, requireReviewRuleForStart } from '../review-rule.ts';
import type { UseCaseContext, ReqBody } from '../context.ts';
import { publishDomainEvent } from '../domain-events.ts';
import { attachExecutionToSchedule } from '../review-sessions.ts';
import { findItemReview, lockActivityChain } from '../reviews/locks.ts';
import { markReviewStarted } from '../reviews/lifecycle.ts';
import { carryForwardObjective } from '../objective.ts';
import {
  assertBaselineSelectable,
  assertReviewRubricReady,
} from '../../../domain/src/review/rubric-model.ts';
import { resolveItemExpertIds } from '../assignments/review-tasks.ts';
import { assertReviewBizAdminNoConflict } from '../role-conflicts.ts';
import { actorRoleOf } from '../../../domain/src/common/permissions.ts';

export async function createExecution(
  ctx: UseCaseContext,
  input: { activityId: string; body: ReqBody<'createExecution'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const activityId = String(input.activityId);
  const body = input.body;
  const startImmediately = Boolean(body.startImmediately);
  assertNoManualExperts(body.expertUserIds);

  const createdResult = await repos.runInTx(async (tx) => {
    // 先锁评审再锁评审项（与评分模型修改、废弃评审的加锁顺序一致）。
    const { activity } = await lockActivityChain(tx, activityId);

    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '项目不存在');

    const [spec, existingExecutions, dependencyActivity] = await Promise.all([
      tx.executions.findReviewSpec(activityId),
      tx.executions.listExecutionsByActivity(activityId),
      activity.dependsOnActivityId
        ? tx.activities.findActivityById(activity.dependsOnActivityId)
        : undefined,
    ]);

    const review = await findItemReview(tx, activity);
    const reviewBaseline = review ? await tx.rubrics.findReviewBaseline(review.id) : undefined;
    if (review) {
      assertReviewNotClosed(review);
      await assertReviewBizAdminNoConflict(tx, actor, review);
      assertExecutionKeepsReviewRubric(reviewBaseline?.id ?? null, {
        baselineId: body.baselineId,
        rubricSnapshot: body.rubricSnapshot,
      });
    }

    // 直接开评须已选用评审模型；筹备中先按评审现在适用的规则算分数上限，开评时再按记下的规则写入。
    const rule = startImmediately
      ? await requireReviewRuleForStart(tx, review)
      : await loadItemRule(tx, review);
    const effectiveBaselineId =
      body.baselineId !== undefined
        ? body.baselineId
          ? String(body.baselineId).trim()
          : null
        : (spec?.rubricBaselineId ?? null);

    let rubricSnapshot: HybridRubricSchemaDTO | undefined = body.rubricSnapshot;
    let sopSnapshot: string = typeof body.sopSnapshot === 'string' ? body.sopSnapshot : '';
    if (!rubricSnapshot && effectiveBaselineId) {
      const baseline = await tx.rubrics.findBaselineById(effectiveBaselineId);
      if (!baseline) throw new DomainError('NOT_FOUND', '指定的评分模型基线不存在');
      // 评审项用评审自己的基线（可能还是临时基线）；其他情况只能选初始基线或已冻结的评审基线。
      if (baseline.id !== reviewBaseline?.id) assertBaselineSelectable(baseline);
      if (startImmediately) assertReviewRubricReady(review, baseline);
      rubricSnapshot = baseline.schemaJson;
      if (!body.sopSnapshot) sopSnapshot = baseline.sopMarkdown;
    }

    // 评审项的专家来自包含该项目的任务（首次开评带入，再评沿用同一批任务的承办人）。
    const experts: UserRecord[] = [];
    const expertIds = review ? await resolveItemExpertIds(tx, review.id, project.id) : [];
    for (const uid of expertIds) {
      const u = await tx.users.findUserById(uid);
      if (u) experts.push(u);
    }
    if (startImmediately && experts.length === 0) {
      throw new DomainError(
        'EXECUTION_NOT_READY',
        '该项目尚未分派专家，请先在评审中分派任务后再开评',
        409,
      );
    }
    if (startImmediately && review && !effectiveBaselineId) {
      assertReviewRubricReady(review, undefined);
    }

    const plan = prepareNewExecution({
      project,
      activity,
      dependencyActivity,
      rule,
      existingExecutions,
      rubricSnapshot: rubricSnapshot ?? emptyPreparingSchema(),
      materialsSnapshot: Array.isArray(body.materialsSnapshot)
        ? body.materialsSnapshot
        : review
          ? [...review.materials, ...activity.materials]
          : undefined,
      experts,
      projectMemberIds: new Set(await tx.projects.getProjectMemberIds(project.id)),
      organizerId: review?.createdBy ?? null,
      startImmediately,
    });

    const executionId = crypto.randomUUID();
    await tx.executions.createExecutionWithExperts({
      execution: {
        id: executionId,
        activityId,
        parentExecutionId: plan.parentExecutionId,
        depth: plan.depth,
        sequenceNo: plan.sequenceNo,
        lifecycleStatus: plan.initialLifecycleStatus,
        outcome: null,
        isRevoked: false,
        rubricBaselineId: effectiveBaselineId,
        rubricSnapshot: plan.validatedSchema,
        sopSnapshot,
        materialsSnapshot: plan.validatedMaterials,
        scoreCap: plan.scoreCap,
        createdBy: actor.id,
      },
      experts: experts.map((exp) => ({
        id: crypto.randomUUID(),
        userId: exp.id,
        assignMode: plan.depth === 1 ? ('TASK' as const) : ('CARRY_OVER' as const),
        assignedBy: actor.id,
      })),
    });

    // 带出同一评审项上一个有录入节点的客观数据；直接开评时须带出后已录完，否则整笔回滚、不建节点。
    const carriedObjectiveCount = await carryForwardObjective(tx, {
      newExecutionId: executionId,
      schema: plan.validatedSchema,
      previousExecutions: existingExecutions,
    });
    if (startImmediately) {
      assertObjectiveDataComplete(
        plan.validatedSchema,
        await tx.executions.listExecutionObjectiveValues(executionId),
      );
    }

    await tx.activities.updateActivityProjection(activityId, 'IN_PROGRESS', executionId);
    // 评审项须已排进一场评审会，开评的这一次记到那条日程上。
    if (startImmediately && review) {
      await attachExecutionToSchedule(tx, activityId, executionId, new Date().toISOString());
    }
    if (startImmediately) await markReviewStarted(tx, activity, ctx);

    if (startImmediately) {
      await publishDomainEvent(tx, {
        type: 'REVIEW_SCORING_STARTED',
        notification: {
          recipientIds: experts.map((exp) => exp.id),
          category: 'TODO_SCORE',
          title: `待打分：${project.name} · ${activity.title}（第 ${plan.depth} 次）`,
          content: '您已被分配参与本次评审，请查看材料并独立完成填报打分。',
          targetUrl: `/executions/${executionId}/score`,
          refEntityId: executionId,
        },
      });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: startImmediately ? 'EXECUTION_STARTED' : 'EXECUTION_CREATED',
      targetType: 'REVIEW_EXECUTION',
      targetId: executionId,
      diffSnapshot: {
        activityId,
        parentExecutionId: plan.parentExecutionId,
        depth: plan.depth,
        sequenceNo: plan.sequenceNo,
        lifecycleStatus: plan.initialLifecycleStatus,
        expertCount: experts.length,
        carriedObjectiveCount,
      },
      clientIp: clientIp,
    });

    const createdExec = await tx.executions.findExecutionById(executionId);
    const createdAssignments = await tx.executions.listExecutionAssignmentsWithUsers(executionId);
    return { execution: createdExec!, experts: createdAssignments };
  });

  return createdResult;
}

/** 评审专家只来自任务分派，不再接受手工名单。 */
export function assertNoManualExperts(expertUserIds: unknown): void {
  if (Array.isArray(expertUserIds) && expertUserIds.length > 0) {
    throw new DomainError(
      'VALIDATION_ERROR',
      '评审专家来自任务分派，不能在执行中手工指定；请在评审中分派或调整任务',
    );
  }
}
