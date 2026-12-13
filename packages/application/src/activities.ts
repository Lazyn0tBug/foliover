import crypto from 'node:crypto';
import {
  prepareNewExecution,
  projectReviewActivityState,
} from '../../domain/src/activities/review/actions.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { UserRecord } from '../../domain/src/common/types.ts';
import {
  excludeConflictingCandidates,
  rankSuggestedExperts,
} from '../../domain/src/activities/review/experts.ts';
import {
  assertExecutionKeepsReviewRubric,
  assertReviewNotClosed,
} from '../../domain/src/activities/review/reviews.ts';
import { validateMaterialRefs } from '../../domain/src/skeleton/actions.ts';
import { type HybridRubricSchemaDTO, validateRetryPolicy } from '../../rubric-core/src/index.ts';
import {
  defaultRetryPolicy,
  emptyPreparingSchema,
  assertCanViewProject,
  sanitizeExecutionForRole,
} from './review-shared.ts';
import type { UseCaseContext, ReqBody } from './context.ts';
import { findItemReview, markReviewStarted } from './reviews.ts';

export async function createActivity(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'createActivity'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const projectId = String(input.projectId);
  const project = await repos.projects.findProjectById(projectId);
  if (!project) {
    throw new DomainError('NOT_FOUND', '项目不存在');
  }

  const body = input.body;
  const title = String(body.title ?? '').trim();
  const stageCode = String(body.stageCode ?? '')
    .trim()
    .toUpperCase();
  // v6：评审项只能经评审创建（POST /reviews），项目下只新建其他类型的活动。
  if (body.activityType !== 'MONTHLY_AUDIT' && body.activityType !== 'CHECKPOINT') {
    throw new DomainError(
      'VALIDATION_ERROR',
      '评审项需在「评审」中创建，项目下只能新建月度检查或检查点活动',
    );
  }
  const activityType = body.activityType;

  if (!title || !stageCode) {
    throw new DomainError('VALIDATION_ERROR', '活动标题与所属阶段编码不能为空');
  }

  const stages = await repos.stages.listStageDefinitions(false);
  const stage = stages.find((s) => s.stageCode === stageCode);
  if (!stage) {
    throw new DomainError('VALIDATION_ERROR', `未找到启用的阶段定义: ${stageCode}`);
  }

  const dependsOnActivityId = body.dependsOnActivityId
    ? String(body.dependsOnActivityId).trim()
    : null;
  if (dependsOnActivityId) {
    const dep = await repos.activities.findActivityById(dependsOnActivityId);
    if (!dep || dep.projectId !== projectId) {
      throw new DomainError('VALIDATION_ERROR', '前置依赖活动必须属于同一个项目');
    }
  }

  const materials = validateMaterialRefs(Array.isArray(body.materials) ? body.materials : []);
  const existingActivities = await repos.activities.listActivitiesByProject(projectId);
  const sortOrder =
    typeof body.sortOrder === 'number' && Number.isInteger(body.sortOrder) && body.sortOrder >= 1
      ? body.sortOrder
      : existingActivities.filter((a) => a.stageCode === stageCode).length + 1;

  const activityId = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    await tx.activities.createActivity({
      id: activityId,
      projectId,
      activityType,
      stageCode: stage.stageCode,
      stageName: stage.name,
      stageOrder: stage.sortOrder,
      title,
      description: typeof body.description === 'string' ? body.description.trim() : null,
      sortOrder,
      dependsOnActivityId,
      materials,
      createdBy: actor.id,
    });

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'ACTIVITY_CREATED',
      targetType: 'ACTIVITY',
      targetId: activityId,
      diffSnapshot: { projectId, activityType, stageCode: stage.stageCode, title },
      clientIp: clientIp,
    });
  });

  const created = await repos.activities.findActivityById(activityId);
  const spec = await repos.executions.findReviewSpec(activityId);
  return { ...created!, reviewSpec: spec ?? null };
}

export async function getActivity(ctx: UseCaseContext, input: { activityId: string }) {
  const { repos, actor } = ctx;
  const activityId = String(input.activityId);
  const activity = await repos.activities.findActivityById(activityId);
  if (!activity) {
    throw new DomainError('NOT_FOUND', '活动不存在');
  }

  const project = await assertCanViewProject(repos, actor, activity.projectId);
  const [reviewSpec, rawExecutions, dependencyActivity] = await Promise.all([
    repos.executions.findReviewSpec(activityId),
    repos.executions.listExecutionsByActivity(activityId),
    activity.dependsOnActivityId
      ? repos.activities.findActivityById(activity.dependsOnActivityId)
      : undefined,
  ]);

  const rubric = reviewSpec?.rubricId
    ? await repos.rubrics.findRubricById(reviewSpec.rubricId)
    : undefined;
  const sanitizedExecutions = await Promise.all(
    rawExecutions.map(async (e) => {
      const experts = await repos.executions.listExecutionAssignmentsWithUsers(e.id);
      return {
        ...sanitizeExecutionForRole(e, actor),
        experts: experts.map((ex) => ({
          id: ex.id,
          userId: ex.userId,
          displayName: ex.displayName,
          deptCode: ex.deptCode,
          industryCode: ex.industryCode,
          assignMode: ex.assignMode,
          status: ex.status,
          replaceReason: ex.replaceReason ?? null,
        })),
      };
    }),
  );

  return {
    activity,
    project,
    dependencyActivity: dependencyActivity
      ? {
          id: dependencyActivity.id,
          title: dependencyActivity.title,
          status: dependencyActivity.status,
        }
      : null,
    reviewSpec: reviewSpec ?? null,
    rubricMeta: rubric
      ? {
          id: rubric.id,
          code: rubric.code,
          name: rubric.name,
          version: rubric.version,
          status: rubric.status,
        }
      : null,
    executions: sanitizedExecutions,
  };
}

export async function updateActivity(
  ctx: UseCaseContext,
  input: { activityId: string; body: ReqBody<'updateActivity'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const activityId = String(input.activityId);
  const existing = await repos.activities.findActivityById(activityId);
  if (!existing) {
    throw new DomainError('NOT_FOUND', '活动不存在');
  }

  const body = input.body;
  if (existing.reviewId) {
    if (body.rubricId !== undefined || body.retryPolicy !== undefined) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        '评审项的评分体系与再评约定在评审中统一设置',
      );
    }
    if (body.stageCode && body.stageCode.trim().toUpperCase() !== existing.stageCode) {
      throw new DomainError('INVALID_STATE_TRANSITION', '评审项的阶段由所属评审决定，不能单独修改');
    }
  }
  let stagePatch: { stageCode: string; stageName: string; stageOrder: number } | undefined;
  if (body.stageCode) {
    const sc = String(body.stageCode).trim().toUpperCase();
    const stages = await repos.stages.listStageDefinitions(false);
    const found = stages.find((s) => s.stageCode === sc);
    if (!found) {
      throw new DomainError('VALIDATION_ERROR', `阶段编码 ${sc} 不存在或未启用`);
    }
    stagePatch = {
      stageCode: found.stageCode,
      stageName: found.name,
      stageOrder: found.sortOrder,
    };
  }

  let dependsOnActivityId = existing.dependsOnActivityId ?? null;
  if (body.dependsOnActivityId !== undefined) {
    if (body.dependsOnActivityId === null || body.dependsOnActivityId === '') {
      dependsOnActivityId = null;
    } else {
      const depId = String(body.dependsOnActivityId).trim();
      if (depId === activityId) {
        throw new DomainError('VALIDATION_ERROR', '活动不能依赖自身');
      }
      const dep = await repos.activities.findActivityById(depId);
      if (!dep || dep.projectId !== existing.projectId) {
        throw new DomainError('VALIDATION_ERROR', '前置依赖活动必须属于同一个项目');
      }
      dependsOnActivityId = depId;
    }
  }

  const materials = body.materials !== undefined ? validateMaterialRefs(body.materials) : undefined;

  const currentSpec = await repos.executions.findReviewSpec(activityId);
  let nextRubricId = currentSpec?.rubricId ?? null;
  if (body.rubricId !== undefined) {
    if (body.rubricId === null || body.rubricId === '') {
      nextRubricId = null;
    } else {
      const r = await repos.rubrics.findRubricById(String(body.rubricId).trim());
      if (!r) throw new DomainError('NOT_FOUND', '指定的评分体系不存在');
      if (r.status !== 'PUBLISHED') {
        throw new DomainError(
          'INVALID_STATE_TRANSITION',
          '只能关联已发布 (PUBLISHED) 状态的评分体系',
        );
      }
      nextRubricId = r.id;
    }
  }

  let nextRetryPolicy = currentSpec?.retryPolicy ?? defaultRetryPolicy();
  if (body.retryPolicy !== undefined) {
    const rp = validateRetryPolicy(body.retryPolicy);
    if (!rp.valid || !rp.data) {
      throw new DomainError('VALIDATION_ERROR', `再评规则无效：${rp.errors.join('；')}`);
    }
    nextRetryPolicy = rp.data;
  }

  await repos.runInTx(async (tx) => {
    await tx.activities.updateActivity(activityId, {
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : undefined,
      description:
        body.description !== undefined
          ? body.description
            ? String(body.description).trim()
            : null
          : undefined,
      ...stagePatch,
      sortOrder: typeof body.sortOrder === 'number' ? body.sortOrder : undefined,
      dependsOnActivityId,
      materials,
    });

    if (
      existing.activityType === 'REVIEW' &&
      (body.rubricId !== undefined || body.retryPolicy !== undefined)
    ) {
      await tx.executions.upsertReviewSpec({
        activityId,
        rubricId: nextRubricId,
        retryPolicy: nextRetryPolicy,
      });
      if (body.retryPolicy !== undefined) {
        const allExecs = await tx.executions.listExecutionsByActivity(activityId);
        const proj = projectReviewActivityState(allExecs, nextRetryPolicy);
        await tx.activities.updateActivityProjection(
          activityId,
          proj.status,
          proj.currentExecutionId,
        );
      }
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'ACTIVITY_UPDATED',
      targetType: 'ACTIVITY',
      targetId: activityId,
      diffSnapshot: { title: body.title ?? existing.title, rubricId: nextRubricId },
      clientIp: clientIp,
    });
  });

  const updated = await repos.activities.findActivityById(activityId);
  const spec = await repos.executions.findReviewSpec(activityId);
  return { ...updated!, reviewSpec: spec ?? null };
}

export async function listExpertCandidates(ctx: UseCaseContext, input: { activityId: string }) {
  const { repos } = ctx;
  const activityId = String(input.activityId);
  const activity = await repos.activities.findActivityById(activityId);
  if (!activity) {
    throw new DomainError('NOT_FOUND', '活动不存在');
  }
  const project = await repos.projects.findProjectById(activity.projectId);
  if (!project) {
    throw new DomainError('NOT_FOUND', '项目不存在');
  }

  const candidates = await repos.executions.listExpertCandidates(project.industryCode);
  return excludeConflictingCandidates(candidates, project, {
    projectMemberIds: new Set(await repos.projects.getProjectMemberIds(project.id)),
  });
}

export async function suggestExperts(
  ctx: UseCaseContext,
  input: { activityId: string; body: ReqBody<'expertSuggestions'> },
) {
  const { repos } = ctx;
  const activityId = String(input.activityId);
  const activity = await repos.activities.findActivityById(activityId);
  if (!activity) {
    throw new DomainError('NOT_FOUND', '活动不存在');
  }
  const project = await repos.projects.findProjectById(activity.projectId);
  if (!project) {
    throw new DomainError('NOT_FOUND', '项目不存在');
  }

  const body = input.body;
  const count = Math.max(1, Math.min(20, Number(body.count ?? 2)));
  const excludeSet = new Set(
    Array.isArray(body.excludeUserIds) ? body.excludeUserIds.map(String) : [],
  );

  const candidates = excludeConflictingCandidates(
    await repos.executions.listExpertCandidates(project.industryCode),
    project,
    { projectMemberIds: new Set(await repos.projects.getProjectMemberIds(project.id)) },
  );
  const suggested = rankSuggestedExperts(candidates, count, excludeSet);

  return suggested;
}

export async function createExecution(
  ctx: UseCaseContext,
  input: { activityId: string; body: ReqBody<'createExecution'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const activityId = String(input.activityId);
  const body = input.body;
  const startImmediately = Boolean(body.startImmediately);
  const assignMode =
    body.assignMode === 'SUGGESTED' || body.assignMode === 'CARRY_OVER'
      ? body.assignMode
      : 'MANUAL';
  const expertUserIds: string[] = Array.isArray(body.expertUserIds)
    ? body.expertUserIds.map((x: unknown) => String(x).trim()).filter(Boolean)
    : [];

  const createdResult = await repos.runInTx(async (tx) => {
    const activity = await tx.activities.findActivityByIdForUpdate(activityId);
    if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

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
    if (review) {
      assertReviewNotClosed(review);
      assertExecutionKeepsReviewRubric(review, {
        rubricId: body.rubricId,
        rubricSnapshot: body.rubricSnapshot,
      });
    }

    const retryPolicy = spec?.retryPolicy ?? defaultRetryPolicy();
    const effectiveRubricId =
      body.rubricId !== undefined
        ? body.rubricId
          ? String(body.rubricId).trim()
          : null
        : (spec?.rubricId ?? null);

    let rubricSnapshot: HybridRubricSchemaDTO | undefined = body.rubricSnapshot;
    let sopSnapshot: string = typeof body.sopSnapshot === 'string' ? body.sopSnapshot : '';
    if (!rubricSnapshot && effectiveRubricId) {
      const rubric = await tx.rubrics.findRubricById(effectiveRubricId);
      if (!rubric) throw new DomainError('NOT_FOUND', '指定的评分体系不存在');
      if (rubric.status !== 'PUBLISHED') {
        throw new DomainError(
          'INVALID_STATE_TRANSITION',
          '只能选用已发布 (PUBLISHED) 状态的评分体系',
        );
      }
      rubricSnapshot = rubric.schemaJson;
      if (!body.sopSnapshot) sopSnapshot = rubric.sopMarkdown;
    }

    const experts: UserRecord[] = [];
    for (const uid of expertUserIds) {
      const u = await tx.admin.findUserById(uid);
      if (!u) {
        throw new DomainError('EXPERT_AVOIDANCE_CONFLICT', `未找到指定专家 ${uid}`, 422);
      }
      experts.push(u);
    }

    const plan = prepareNewExecution({
      project,
      activity,
      dependencyActivity,
      retryPolicy,
      existingExecutions,
      rubricSnapshot: rubricSnapshot ?? emptyPreparingSchema(),
      materialsSnapshot: Array.isArray(body.materialsSnapshot)
        ? body.materialsSnapshot
        : review
          ? [...review.materials, ...activity.materials]
          : undefined,
      experts,
      projectMemberIds: new Set(await tx.projects.getProjectMemberIds(project.id)),
      requestedScoreCap: body.scoreCap !== undefined ? body.scoreCap : undefined,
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
        rubricId: effectiveRubricId,
        rubricSnapshot: plan.validatedSchema,
        sopSnapshot,
        materialsSnapshot: plan.validatedMaterials,
        scoreCap: plan.scoreCap,
        createdBy: actor.id,
      },
      experts: experts.map((exp) => ({
        id: crypto.randomUUID(),
        userId: exp.id,
        assignMode,
        assignedBy: actor.id,
      })),
    });

    await tx.activities.updateActivityProjection(activityId, 'IN_PROGRESS', executionId);
    if (startImmediately) await markReviewStarted(tx, activity);

    if (startImmediately) {
      for (const exp of experts) {
        await tx.notifications.insertNotification({
          id: crypto.randomUUID(),
          recipientId: exp.id,
          category: 'TODO_SCORE',
          title: `待打分：${project.name} · ${activity.title}（第 ${plan.depth} 次）`,
          content: '您已被分配参与本次评审，请查看材料并独立完成填报打分。',
          targetUrl: `/executions/${executionId}/score`,
          refEntityId: executionId,
        });
      }
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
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
      },
      clientIp: clientIp,
    });

    const createdExec = await tx.executions.findExecutionById(executionId);
    const createdAssignments = await tx.executions.listExecutionAssignmentsWithUsers(executionId);
    return { execution: createdExec!, experts: createdAssignments };
  });

  return createdResult;
}
