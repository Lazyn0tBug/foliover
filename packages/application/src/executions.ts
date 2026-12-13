import crypto from 'node:crypto';
import {
  assertCanReplaceExecutionExpert,
  assertCanReturnExecutionSubmission,
  assertCanStartExecution,
  assertCanViewExecutionScores,
  completeReviewExecution,
  planRevokeOrAbortExecution,
  validateAndScoreHybridSubmission,
  validateHybridDraftSubmission,
} from '../../domain/src/activities/review/actions.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import {
  assertExecutionKeepsReviewRubric,
  assertReviewNotClosed,
} from '../../domain/src/activities/review/reviews.ts';
import { validateMaterialRefs } from '../../domain/src/skeleton/actions.ts';
import type { MaterialRef } from '../../domain/src/skeleton/types.ts';
import {
  HybridRubricSchema,
  type HybridRubricSchemaDTO,
  type HybridVerdictResultDTO,
  type SubmissionResponsesDTO,
} from '../../rubric-core/src/index.ts';
import {
  defaultRetryPolicy,
  assertCanViewProject,
  sanitizeExecutionForRole,
} from './review-shared.ts';
import type { UseCaseContext, ReqBody } from './context.ts';
import { assertNoManualExperts } from './activities.ts';
import {
  moveProjectOnReplacement,
  refreshReviewTaskStatuses,
  resolveItemExpertIds,
} from './review-tasks.ts';
import { findItemReview, markReviewStarted, resumeReviewAfterRevoke } from './reviews.ts';

export async function updateExecution(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'updateExecution'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const body = input.body;
  assertNoManualExperts(body.expertUserIds);

  const updatedResult = await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');
    if (exec.isRevoked || exec.lifecycleStatus !== 'PREPARING') {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        '仅处于「筹备中 (PREPARING)」的执行节点可调整配置',
      );
    }

    const activity = await tx.activities.findActivityById(exec.activityId);
    if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');
    const review = await findItemReview(tx, activity);
    if (review) {
      assertReviewNotClosed(review);
      assertExecutionKeepsReviewRubric(review, {
        rubricId: body.rubricId,
        rubricSnapshot: body.rubricSnapshot,
      });
    }

    let nextRubricId = exec.rubricId ?? null;
    let nextRubricSnapshot: HybridRubricSchemaDTO | undefined;
    let nextSopSnapshot: string | undefined =
      typeof body.sopSnapshot === 'string' ? body.sopSnapshot : undefined;

    if (body.rubricId !== undefined) {
      if (body.rubricId === null) {
        nextRubricId = null;
      } else {
        const rubric = await tx.rubrics.findRubricById(String(body.rubricId).trim());
        if (!rubric) throw new DomainError('NOT_FOUND', '指定的评分体系不存在');
        if (rubric.status !== 'PUBLISHED') {
          throw new DomainError(
            'INVALID_STATE_TRANSITION',
            '只能选用已发布 (PUBLISHED) 状态的评分体系',
          );
        }
        nextRubricId = rubric.id;
        nextRubricSnapshot = rubric.schemaJson;
        if (nextSopSnapshot === undefined) nextSopSnapshot = rubric.sopMarkdown;
      }
    }

    if (body.rubricSnapshot !== undefined) {
      const check = HybridRubricSchema.safeParse(body.rubricSnapshot);
      if (!check.valid || !check.data) {
        throw new DomainError('VALIDATION_ERROR', `评分体系快照无效：${check.errors.join('；')}`);
      }
      nextRubricSnapshot = check.data;
    }

    const nextMaterials: MaterialRef[] | undefined =
      body.materialsSnapshot !== undefined
        ? validateMaterialRefs(body.materialsSnapshot)
        : undefined;

    await tx.executions.updatePreparingExecution(execId, {
      rubricId: nextRubricId,
      rubricSnapshot: nextRubricSnapshot,
      sopSnapshot: nextSopSnapshot,
      materialsSnapshot: nextMaterials,
      scoreCap: body.scoreCap !== undefined ? body.scoreCap : undefined,
    });

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'EXECUTION_UPDATED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      diffSnapshot: {
        rubricId: nextRubricId,
      },
      clientIp: clientIp,
    });

    const updated = await tx.executions.findExecutionById(execId);
    const experts = await tx.executions.listExecutionAssignmentsWithUsers(execId);
    return { execution: updated!, experts };
  });

  return updatedResult;
}

export async function startExecution(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);

  const started = await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const activity = await tx.activities.findActivityByIdForUpdate(exec.activityId);
    if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');
    const dependencyActivity = activity.dependsOnActivityId
      ? await tx.activities.findActivityById(activity.dependsOnActivityId)
      : undefined;

    const review = await findItemReview(tx, activity);
    if (review) {
      assertReviewNotClosed(review);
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
      const u = await tx.admin.findUserById(a.userId);
      if (u) experts.push(u);
    }
    if (review && experts.length === 0) {
      throw new DomainError(
        'EXECUTION_NOT_READY',
        '该项目尚未分派专家，请先在评审中分派任务后再开评',
        409,
      );
    }

    const validSchema = assertCanStartExecution({
      project,
      activity,
      dependencyActivity,
      execution: exec,
      experts,
      projectMemberIds: new Set(await tx.projects.getProjectMemberIds(project.id)),
    });

    await tx.executions.startExecution(execId, {
      rubricSnapshot: validSchema,
      sopSnapshot: exec.sopSnapshot,
      materialsSnapshot: exec.materialsSnapshot,
    });
    await markReviewStarted(tx, activity);

    for (const exp of experts) {
      await tx.notifications.insertNotification({
        id: crypto.randomUUID(),
        recipientId: exp.id,
        category: 'TODO_SCORE',
        title: `待打分：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
        content: '评审已正式启动，请核对材料与评分标准并完成独立打分。',
        targetUrl: `/executions/${execId}/score`,
        refEntityId: execId,
      });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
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

export async function getExecution(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, actor } = ctx;
  if (actor.platformRole === 'SYS_ADMIN') {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看评审执行详情');
  }
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const activity = await repos.activities.findActivityById(exec.activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

  const activeAssignment = await repos.executions.findActiveExecutionAssignment(execId, actor.id);
  if (!activeAssignment) {
    await assertCanViewProject(repos, actor, activity.projectId);
  }

  const project = await repos.projects.findProjectById(activity.projectId);
  const assignments = await repos.executions.listExecutionAssignmentsWithUsers(execId);

  return {
    execution: sanitizeExecutionForRole(exec, actor),
    activity,
    project,
    experts: assignments.map((a) => ({
      id: a.id,
      userId: a.userId,
      displayName: a.displayName,
      deptCode: a.deptCode,
      industryCode: a.industryCode,
      assignMode: a.assignMode,
      status: a.status,
      replaceReason: a.replaceReason ?? null,
    })),
  };
}

export async function getMySubmission(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, actor } = ctx;
  if (actor.platformRole === 'SYS_ADMIN') {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止进入专家评分工作台');
  }
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const assignment = await repos.executions.findActiveExecutionAssignment(execId, actor.id);
  if (!assignment) {
    throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效分配专家');
  }

  const activity = await repos.activities.findActivityById(exec.activityId);
  const project = activity ? await repos.projects.findProjectById(activity.projectId) : undefined;

  let submission = await repos.executions.findActiveExecutionSubmission(execId, actor.id);
  if (!submission && !exec.isRevoked && exec.lifecycleStatus === 'SCORING') {
    const subId = crypto.randomUUID();
    await repos.executions.saveDraftSubmission({
      id: subId,
      executionId: execId,
      expertId: actor.id,
      responses: { items: [] },
      computedTotalScore: null,
      overallComment: '',
    });
    submission = await repos.executions.findActiveExecutionSubmission(execId, actor.id);
  }

  return {
    execution: {
      id: exec.id,
      activityId: exec.activityId,
      depth: exec.depth,
      sequenceNo: exec.sequenceNo,
      lifecycleStatus: exec.lifecycleStatus,
      isRevoked: exec.isRevoked,
      scoreCap: exec.scoreCap,
      rubricSnapshot: exec.rubricSnapshot,
      sopSnapshot: exec.sopSnapshot,
      materialsSnapshot: exec.materialsSnapshot,
    },
    activity,
    project,
    submission: submission ?? null,
  };
}

export async function saveMyDraft(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'submission'> },
) {
  const { repos, actor } = ctx;
  const execId = String(input.execId);
  const body = input.body;
  const responses: SubmissionResponsesDTO = body.responses ?? { items: [] };
  const overallComment = typeof body.overallComment === 'string' ? body.overallComment : '';

  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const [assignment, existingSub] = await Promise.all([
    repos.executions.findActiveExecutionAssignment(execId, actor.id),
    repos.executions.findActiveExecutionSubmission(execId, actor.id),
  ]);

  const totals = validateHybridDraftSubmission({
    execution: exec,
    assignment,
    submission: existingSub,
    responses,
  });

  const subId = existingSub?.id ?? crypto.randomUUID();
  await repos.executions.saveDraftSubmission({
    id: subId,
    executionId: execId,
    expertId: actor.id,
    responses,
    computedTotalScore: totals.normalizedScore,
    overallComment,
  });

  const saved = await repos.executions.findActiveExecutionSubmission(execId, actor.id);
  return saved!;
}

export async function submitMySubmission(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'submission'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const body = input.body;
  const responses: SubmissionResponsesDTO = body.responses ?? { items: [] };
  const overallComment = typeof body.overallComment === 'string' ? body.overallComment : '';

  const submitted = await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const [assignment, existingSub, activity] = await Promise.all([
      tx.executions.findActiveExecutionAssignment(execId, actor.id),
      tx.executions.findActiveExecutionSubmission(execId, actor.id),
      tx.activities.findActivityById(exec.activityId),
    ]);
    const project = activity ? await tx.projects.findProjectById(activity.projectId) : undefined;

    const totals = validateAndScoreHybridSubmission({
      execution: exec,
      assignment,
      submission: existingSub,
      responses,
      overallComment,
    });

    const itemMetaMap = new Map(
      exec.rubricSnapshot.dimensions.flatMap((d) => d.items.map((it) => [it.itemId, it] as const)),
    );
    const respMap = new Map(responses.items.map((r) => [r.itemId, r] as const));

    const expandedItems: Array<{
      id: string;
      itemId: string;
      itemType: 'SCORE' | 'PASS_FAIL' | 'THRESHOLD' | 'TEXT';
      categoryTag?: string | null;
      scoreValue?: number | null;
      boolValue?: boolean | null;
      metricValue?: number | null;
      comment: string;
    }> = [];

    for (const [itemId, meta] of itemMetaMap.entries()) {
      const r = respMap.get(itemId);
      expandedItems.push({
        id: crypto.randomUUID(),
        itemId,
        itemType: meta.itemType,
        categoryTag: meta.categoryTag ?? null,
        scoreValue: meta.itemType === 'SCORE' ? (r?.scoreValue ?? null) : null,
        boolValue: meta.itemType === 'PASS_FAIL' ? (r?.passedValue ?? null) : null,
        metricValue: meta.itemType === 'THRESHOLD' ? (r?.metricValue ?? null) : null,
        comment: (r?.comment ?? '').trim(),
      });
    }

    const subId = existingSub?.id ?? crypto.randomUUID();
    await tx.executions.submitExecutionSubmission({
      submissionId: subId,
      executionId: execId,
      expertId: actor.id,
      responses,
      computedTotalScore: totals.normalizedScore,
      overallComment,
      expandedItems,
    });

    // Notify BIZ_ADMIN if all assigned experts have submitted
    const [assignments, subs] = await Promise.all([
      tx.executions.listExecutionAssignments(execId),
      tx.executions.listExecutionSubmissions(execId),
    ]);
    const activeExpertIds = assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId);
    const submittedExpertIds = new Set(
      subs.filter((s) => s.status === 'SUBMITTED').map((s) => s.expertId),
    );
    const allSubmitted =
      activeExpertIds.length > 0 && activeExpertIds.every((id) => submittedExpertIds.has(id));

    if (allSubmitted && project && activity) {
      for (const admId of await tx.projects.listActiveBizAdminIds()) {
        await tx.notifications.insertNotification({
          id: crypto.randomUUID(),
          recipientId: admId,
          category: 'TODO_COMPLETE',
          title: `待出分：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
          content: '所有有效分配专家均已提交评审，可执行确定性汇总出分。',
          targetUrl: `/activities/${activity.id}`,
          refEntityId: execId,
        });
      }
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'SUBMISSION_SUBMITTED',
      targetType: 'REVIEW_SUBMISSION',
      targetId: subId,
      diffSnapshot: { executionId: execId, allSubmitted },
      clientIp: clientIp,
    });

    return (await tx.executions.findActiveExecutionSubmission(execId, actor.id))!;
  });

  return submitted;
}

export async function getExecutionProgress(ctx: UseCaseContext, input: { execId: string }) {
  const { repos } = ctx;
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const [assignments, submissions] = await Promise.all([
    repos.executions.listExecutionAssignmentsWithUsers(execId),
    repos.executions.listExecutionSubmissions(execId),
  ]);
  const subMap = new Map(
    submissions.filter((s) => s.status !== 'DISCARDED').map((s) => [s.expertId, s] as const),
  );

  // Strictly NO scores or comments returned here
  return {
    executionId: exec.id,
    lifecycleStatus: exec.lifecycleStatus,
    isRevoked: exec.isRevoked,
    experts: assignments.map((a) => {
      const sub = subMap.get(a.userId);
      return {
        assignmentId: a.id,
        userId: a.userId,
        username: a.username,
        displayName: a.displayName,
        deptCode: a.deptCode,
        industryCode: a.industryCode,
        assignMode: a.assignMode,
        assignStatus: a.status,
        replaceReason: a.replaceReason ?? null,
        submissionId: sub?.id ?? null,
        submissionStatus: sub?.status ?? null,
        returnCount: sub?.returnCount ?? 0,
        lastReturnReason: sub?.lastReturnReason ?? null,
        submittedAt: sub?.submittedAt ?? null,
      };
    }),
  };
}

export async function returnSubmission(
  ctx: UseCaseContext,
  input: { execId: string; subId: string; body: ReqBody<'reason'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const subId = String(input.subId);
  const body = input.body;
  const reason = String(body.reason ?? '').trim();

  await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const sub = await tx.executions.findExecutionSubmissionById(subId, execId);
    assertCanReturnExecutionSubmission(exec, sub, reason);

    await tx.executions.returnSubmissionToDraft(subId, reason);

    const activity = await tx.activities.findActivityById(exec.activityId);
    const project = activity ? await tx.projects.findProjectById(activity.projectId) : undefined;
    await tx.notifications.insertNotification({
      id: crypto.randomUUID(),
      recipientId: sub!.expertId,
      category: 'SUBMISSION_RETURNED',
      title: `评分被退回修改：${project?.name ?? ''} · ${activity?.title ?? ''}`,
      content: `退回原因：${reason}`,
      targetUrl: `/executions/${execId}/score`,
      refEntityId: execId,
    });

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'SUBMISSION_RETURNED',
      targetType: 'REVIEW_SUBMISSION',
      targetId: subId,
      reason,
      diffSnapshot: { executionId: execId, expertId: sub!.expertId },
      clientIp: clientIp,
    });
  });

  return { returned: true };
}

export async function replaceExecutionExpert(
  ctx: UseCaseContext,
  input: { execId: string; userId: string; body: ReqBody<'replaceExpert'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const oldUserId = String(input.userId);
  const body = input.body;
  const newUserId = String(body.newUserId ?? '').trim();
  const reason = String(body.reason ?? '').trim();

  if (!newUserId) {
    throw new DomainError('VALIDATION_ERROR', '请选择拟替换的新专家 newUserId');
  }

  await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const activity = await tx.activities.findActivityById(exec.activityId);
    if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

    const [assignments, oldSubmission, newExpert] = await Promise.all([
      tx.executions.listExecutionAssignments(execId),
      tx.executions.findActiveExecutionSubmission(execId, oldUserId),
      tx.admin.findUserById(newUserId),
    ]);

    const oldAssignment = assignments.find(
      (a) => a.userId === oldUserId && a.status === 'ASSIGNED',
    );
    const activeExpertIds = new Set(
      assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
    );

    assertCanReplaceExecutionExpert({
      execution: exec,
      oldAssignment,
      oldSubmission,
      newExpert,
      project,
      projectMemberIds: new Set(await tx.projects.getProjectMemberIds(project.id)),
      activeExpertIds,
      reason,
    });

    await tx.executions.replaceExecutionExpert({
      oldAssignmentId: oldAssignment!.id,
      executionId: execId,
      newAssignmentId: crypto.randomUUID(),
      newUserId,
      reason,
      actorId: actor.id,
      discardSubmissionId: oldSubmission?.id,
    });

    // v6：更换专家是锁定任务唯一允许的调整——项目从原专家的任务移到新专家的任务。
    const review = await findItemReview(tx, activity);
    if (review) {
      await moveProjectOnReplacement(tx, {
        review,
        projectId: project.id,
        oldUserId,
        newUserId,
        actorId: actor.id,
      });
      await refreshReviewTaskStatuses(tx, review.id);
    }

    await tx.notifications.insertNotification({
      id: crypto.randomUUID(),
      recipientId: oldUserId,
      category: 'EXPERT_REPLACED',
      title: `评审分配已调整：${project.name} · ${activity.title}`,
      content: `调离原因：${reason}`,
      targetUrl: `/projects/${project.id}`,
      refEntityId: execId,
    });
    await tx.notifications.insertNotification({
      id: crypto.randomUUID(),
      recipientId: newUserId,
      category: 'TODO_SCORE',
      title: `待打分（替补分配）：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
      content: '您已被替补分配参与本次评审，请查收材料并完成打分。',
      targetUrl: `/executions/${execId}/score`,
      refEntityId: execId,
    });

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'EXPERT_REPLACED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      reason,
      diffSnapshot: { oldUserId, newUserId },
      clientIp: clientIp,
    });
  });

  return { replaced: true };
}

export async function completeExecution(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'completeExecution'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const body = input.body;
  const summaryComment =
    typeof body.summaryComment === 'string' && body.summaryComment.trim()
      ? body.summaryComment.trim()
      : null;

  const completed = await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const activity = await tx.activities.findActivityByIdForUpdate(exec.activityId);
    if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

    const [spec, allExecutions, assignments, submissions] = await Promise.all([
      tx.executions.findReviewSpec(exec.activityId),
      tx.executions.listExecutionsByActivity(exec.activityId),
      tx.executions.listExecutionAssignments(execId),
      tx.executions.listExecutionSubmissions(execId),
    ]);

    const retryPolicy = spec?.retryPolicy ?? defaultRetryPolicy();
    const plan = completeReviewExecution({
      execution: exec,
      allExecutions,
      retryPolicy,
      assignments,
      submissions,
    });

    await tx.executions.completeExecution(execId, {
      submittedExpertCount: plan.submittedExpertCount,
      verdict: plan.verdict,
      summaryComment,
      completedBy: actor.id,
    });

    await tx.activities.updateActivityProjection(
      activity.id,
      plan.projectedActivityState.status,
      plan.projectedActivityState.currentExecutionId,
    );
    if (activity.reviewId) await refreshReviewTaskStatuses(tx, activity.reviewId);

    for (const uid of await tx.projects.getProjectMemberIds(project.id)) {
      await tx.notifications.insertNotification({
        id: crypto.randomUUID(),
        recipientId: uid,
        category: 'EXECUTION_COMPLETED',
        title: `评审结果已出：${project.name} · ${activity.title}（${plan.verdict.passed ? '通过' : '未通过'}）`,
        content:
          plan.verdict.finalScore !== null
            ? `最终得分 ${plan.verdict.finalScore}，结论：${plan.verdict.outcome}`
            : `门禁结论：${plan.verdict.outcome}`,
        targetUrl: `/executions/${execId}/result`,
        refEntityId: execId,
      });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'EXECUTION_COMPLETED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      diffSnapshot: {
        activityId: activity.id,
        outcome: plan.outcome,
        finalScore: plan.verdict.finalScore,
        gatePassed: plan.verdict.gatePassed,
        projectedActivityStatus: plan.projectedActivityState.status,
      },
      clientIp: clientIp,
    });

    return {
      execution: (await tx.executions.findExecutionById(execId))!,
      verdict: plan.verdict,
      activityStatus: plan.projectedActivityState.status,
    };
  });

  return completed;
}

export async function revokeExecution(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'reason'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const body = input.body;
  const reason = String(body.reason ?? '').trim();

  const revoked = await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const activity = await tx.activities.findActivityByIdForUpdate(exec.activityId);
    if (!activity) throw new DomainError('NOT_FOUND', '所属活动不存在');
    const project = await tx.projects.findProjectById(activity.projectId);
    if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

    // 评审关闭后不重新开放；唯一的例外是废止某个评审项的结果，该项随之继续评审。
    const review = await findItemReview(tx, activity);

    const [spec, allExecutions, assignments] = await Promise.all([
      tx.executions.findReviewSpec(exec.activityId),
      tx.executions.listExecutionsByActivity(exec.activityId),
      tx.executions.listExecutionAssignments(execId),
    ]);

    const retryPolicy = spec?.retryPolicy ?? defaultRetryPolicy();
    const plan = planRevokeOrAbortExecution({
      target: exec,
      allExecutions,
      retryPolicy,
      reason,
    });

    await tx.executions.revokeOrAbortExecution(execId, {
      lifecycleStatus: plan.lifecycleStatus,
      outcome: plan.outcome,
      revokedBy: actor.id,
      reason,
      submittedExpertCount:
        plan.mode === 'ABORT_AND_REVOKE' ? plan.submittedExpertCount : undefined,
      resultSummary: plan.mode === 'ABORT_AND_REVOKE' ? plan.resultSummary : undefined,
    });

    await tx.activities.updateActivityProjection(
      activity.id,
      plan.projectedActivityState.status,
      plan.projectedActivityState.currentExecutionId,
    );
    const reviewResumed = review
      ? await resumeReviewAfterRevoke(tx, review, plan.projectedActivityState.status)
      : false;
    if (review) await refreshReviewTaskStatuses(tx, review.id);

    const recipientSet = new Set<string>([
      ...(await tx.projects.getProjectMemberIds(project.id)),
      ...assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId),
    ]);
    for (const uid of recipientSet) {
      await tx.notifications.insertNotification({
        id: crypto.randomUUID(),
        recipientId: uid,
        category: 'EXECUTION_REVOKED',
        title: `评审已撤回作废：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
        content: `原因：${reason}（不消耗再评次数，可基于父节点重新发起）`,
        targetUrl: `/activities/${activity.id}`,
        refEntityId: execId,
      });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'EXECUTION_REVOKED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      reason,
      diffSnapshot: {
        mode: plan.mode,
        activityId: activity.id,
        projectedActivityStatus: plan.projectedActivityState.status,
        newCurrentExecutionId: plan.projectedActivityState.currentExecutionId,
        ...(reviewResumed ? { reviewResumedId: review?.id } : {}),
      },
      clientIp: clientIp,
    });

    return {
      execution: (await tx.executions.findExecutionById(execId))!,
      mode: plan.mode,
      projectedActivityState: plan.projectedActivityState,
    };
  });

  return revoked;
}

export async function getExecutionResult(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, actor } = ctx;
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const activity = await repos.activities.findActivityById(exec.activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

  // Deny SYS_ADMIN first, then check project visibility & SCORING blind isolation
  if (actor.platformRole === 'SYS_ADMIN') {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看任何评审分值与专家意见明细');
  }
  const activeAssignment = await repos.executions.findActiveExecutionAssignment(execId, actor.id);
  if (!activeAssignment) {
    await assertCanViewProject(repos, actor, activity.projectId);
  }
  assertCanViewExecutionScores(actor.platformRole, exec);

  const project = await repos.projects.findProjectById(activity.projectId);
  const summary = exec.resultSummary;

  if (summary && 'abortedBeforeCompletion' in summary && summary.abortedBeforeCompletion) {
    return {
      execution: exec,
      activity,
      project,
      abortedBeforeCompletion: true,
      revokeReason: exec.revokeReason ?? null,
      verdict: null,
      experts: [],
    };
  }

  const expertSubmissions =
    await repos.executions.listSubmittedExecutionSubmissionsWithUsers(execId);
  return {
    execution: exec,
    activity,
    project,
    abortedBeforeCompletion: false,
    revokeReason: exec.revokeReason ?? null,
    verdict: summary as HybridVerdictResultDTO,
    experts: expertSubmissions.map((s) => ({
      submissionId: s.id,
      userId: s.expertId,
      displayName: s.displayName,
      deptCode: s.deptCode,
      industryCode: s.industryCode,
      computedTotalScore: s.computedTotalScore,
      overallComment: s.overallComment,
      responses: s.responses,
      submittedAt: s.submittedAt,
    })),
  };
}

/** 汇总成绩表导出：校验权限与状态，生成工作簿；HTTP 下载头由接口层设置。 */
export async function exportExecutionWorkbook(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, services, actor } = ctx;

  if (actor.platformRole === 'SYS_ADMIN') {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止导出评审分值明细');
  }
  const execId = input.execId;
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const activity = await repos.activities.findActivityById(exec.activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

  const project = await assertCanViewProject(repos, actor, activity.projectId);
  assertCanViewExecutionScores(actor.platformRole, exec);

  const summary = exec.resultSummary;
  if (!summary || ('abortedBeforeCompletion' in summary && summary.abortedBeforeCompletion)) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '该评审在打分完成前已中止撤回，无可导出的汇总成绩表',
    );
  }

  const experts = await repos.executions.listSubmittedExecutionSubmissionsWithUsers(execId);
  const workbook = await services.buildExecutionExportWorkbook({
    projectName: project.name,
    projectCode: project.projectCode,
    stageName: activity.stageName,
    activityTitle: activity.title,
    depth: exec.depth,
    sequenceNo: exec.sequenceNo,
    rubric: exec.rubricSnapshot,
    verdict: summary as HybridVerdictResultDTO,
    experts: experts.map((e) => ({
      displayName: e.displayName,
      computedTotalScore: e.computedTotalScore ?? null,
      overallComment: e.overallComment,
      responses: e.responses,
    })),
  });

  return { fileName: `${project.projectCode}_${activity.title}_D${exec.depth}.xlsx`, workbook };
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
