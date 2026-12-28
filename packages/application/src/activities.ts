import crypto from 'node:crypto';
import { projectReviewActivityState } from '../../domain/src/review/execution/state.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import { validateMaterialRefs } from '../../domain/src/research/actions.ts';
import { validateRetryPolicy } from '../../rubric-core/src/index.ts';
import {
  defaultRetryPolicy,
  assertCanViewProject,
  sanitizeExecutionForRole,
} from './review-shared.ts';
import type { UseCaseContext, ReqBody } from './context.ts';
import { assertBaselineSelectable } from '../../domain/src/review/rubric-model.ts';
import { resolveItemExpertIds } from './assignments/review-tasks.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';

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
  // 评审项只能经评审创建（POST /reviews），项目下只新建其他类型的活动。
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
      actorRole: actorRoleOf(actor),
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

  const baseline = reviewSpec?.rubricBaselineId
    ? await repos.rubrics.findBaselineById(reviewSpec.rubricBaselineId)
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
    rubricMeta: baseline
      ? {
          baselineId: baseline.id,
          rubricId: baseline.rubricId,
          code: baseline.code,
          name: baseline.name,
          kind: baseline.kind,
          revision: baseline.revision,
          frozen: !!baseline.frozenAt,
        }
      : null,
    executions: sanitizedExecutions,
    taskExperts: await listTaskExperts(repos, activity),
  };
}

/** 评审项按任务确定的专家（开评时带入执行）；尚未分派时为空。 */
async function listTaskExperts(
  repos: UseCaseContext['repos'],
  activity: { reviewId?: string | null; projectId: string },
) {
  if (!activity.reviewId) return [];
  const ids = await resolveItemExpertIds(repos, activity.reviewId, activity.projectId);
  if (ids.length === 0) return [];
  const byId = new Map((await repos.users.findUsersByIds(ids)).map((u) => [u.id, u]));
  const experts = [];
  for (const id of ids) {
    const u = byId.get(id);
    if (u) {
      experts.push({
        userId: u.id,
        displayName: u.displayName,
        deptCode: u.deptCode,
        industryCode: u.industryCode,
      });
    }
  }
  return experts;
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
    if (body.baselineId !== undefined || body.retryPolicy !== undefined) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        '评审项的评分模型与再评约定在评审中统一设置',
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
      const projectActivities = await repos.activities.listActivitiesByProject(existing.projectId);
      const depById = new Map(projectActivities.map((a) => [a.id, a.dependsOnActivityId ?? null]));
      const visited = new Set<string>([activityId]);
      let cursor: string | null = depId;
      while (cursor) {
        if (visited.has(cursor)) {
          throw new DomainError('VALIDATION_ERROR', '活动之间不能形成循环依赖');
        }
        visited.add(cursor);
        cursor = depById.get(cursor) ?? null;
      }
      dependsOnActivityId = depId;
    }
  }

  const materials = body.materials !== undefined ? validateMaterialRefs(body.materials) : undefined;

  const currentSpec = await repos.executions.findReviewSpec(activityId);
  let nextBaselineId = currentSpec?.rubricBaselineId ?? null;
  if (body.baselineId !== undefined) {
    if (body.baselineId === null || body.baselineId === '') {
      nextBaselineId = null;
    } else {
      const b = await repos.rubrics.findBaselineById(String(body.baselineId).trim());
      if (!b) throw new DomainError('NOT_FOUND', '指定的评分模型基线不存在');
      assertBaselineSelectable(b);
      nextBaselineId = b.id;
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
      (body.baselineId !== undefined || body.retryPolicy !== undefined)
    ) {
      await tx.executions.upsertReviewSpec({
        activityId,
        rubricBaselineId: nextBaselineId,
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
      actorRole: actorRoleOf(actor),
      action: 'ACTIVITY_UPDATED',
      targetType: 'ACTIVITY',
      targetId: activityId,
      diffSnapshot: { title: body.title ?? existing.title, baselineId: nextBaselineId },
      clientIp: clientIp,
    });
  });

  const updated = await repos.activities.findActivityById(activityId);
  const spec = await repos.executions.findReviewSpec(activityId);
  return { ...updated!, reviewSpec: spec ?? null };
}
