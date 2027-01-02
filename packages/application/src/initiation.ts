/**
 * 立项确认、立项退回与项目负责人主动撤回（DOC-02 §6.1、§8.2）：
 * - 业务管理员登记立项确认（已立项：进入日常管理，至少 1 份依据资料；未立项：关闭未终结评审项并移出未开始任务）；
 * - 业务管理员可退回立项中项目，项目负责人可主动撤回，项目结局转为未立项。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import {
  planInitiationConfirmation,
  planInitiationTermination,
} from '../../domain/src/research/initiation.ts';
import type { Confirmation } from '../../domain/src/tasks/confirmations.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { loadProjectProgress } from './projects.ts';
import { loadProjectMaterials } from './review-confirmations.ts';
import { assertCanViewProject, uniqueIds } from './review-shared.ts';
import { dispatchProjectHalted } from './task-executors.ts';
import { moveOutOfUnstartedTasks } from './termination.ts';
import { emitWorkflowFact } from './workflow-fact.ts';

const nowIso = () => new Date().toISOString();

async function hasScoringExecution(tx: RepositoryBundle, projectId: string): Promise<boolean> {
  const activities = await tx.activities.listActivitiesByProject(projectId);
  if (activities.length === 0) return false;
  const execs = await tx.executions.listExecutionSummariesByActivityIds(
    activities.map((a) => a.id),
  );
  return execs.some((e) => !e.isRevoked && e.lifecycleStatus === 'SCORING');
}

/** 查找项目集任务树中的立项确认任务 */
async function findInitiationConfirmTask(tx: RepositoryBundle, projectSetId: string | null) {
  if (!projectSetId) return undefined;
  const tasks = await tx.tasks.listTasks(projectSetId);
  return tasks.find(
    (t) =>
      t.taskKind === 'AFFAIR' &&
      (t.templateCode === 'INITIATION_CONFIRM' || t.name.includes('立项确认')),
  );
}

/** 登记已立项后，如果项目集任务树中有立项确认任务，同步标记本项目的任务项完成 */
async function completeInitiationConfirmTaskItem(
  tx: RepositoryBundle,
  projectSetId: string | null,
  projectId: string,
  actorId: string,
): Promise<void> {
  if (!projectSetId) return;
  const confirmTask = await findInitiationConfirmTask(tx, projectSetId);
  if (!confirmTask) return;
  const items = await tx.tasks.listTaskItems(projectSetId);
  const item = items.find((i) => i.taskId === confirmTask.id && i.projectId === projectId);
  if (!item || item.removedAt || item.completedAt) return;
  const at = nowIso();
  if (!confirmTask.startedAt) await tx.tasks.setTaskStartedAt(confirmTask.id, at);
  await tx.tasks.updateTaskItem(confirmTask.id, projectId, {
    completedAt: at,
    completedBy: actorId,
  });
}

/** 业务管理员登记立项确认（已立项 / 未立项） */
export async function registerInitiationConfirmation(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'registerInitiationConfirmation'> },
) {
  const projectId = String(input.projectId);
  const row = await ctx.repos.runInTx(async (tx) => {
    const project = await tx.projects.findProjectByIdForUpdate(projectId);
    if (!project) throw new DomainError('NOT_FOUND', '项目不存在');
    const [progressOf, existing, hasScoring, materials] = await Promise.all([
      loadProjectProgress(tx, [projectId]),
      tx.taskConclusions.listByTargets('PROJECT', [projectId]),
      hasScoringExecution(tx, projectId),
      loadProjectMaterials(tx, projectId, uniqueIds(input.body.materialIds)),
    ]);

    const plan = planInitiationConfirmation({
      projectId,
      progress: progressOf(projectId),
      existing,
      hasScoring,
      result: input.body.result,
      materials,
      note: input.body.note,
    });
    const initConfirmTask = await findInitiationConfirmTask(tx, project.projectSetId);
    const confirmation: Confirmation = {
      ...plan,
      id: crypto.randomUUID(),
      taskId: initConfirmTask?.id ?? null,
      registeredBy: ctx.actor.id,
      registeredAt: nowIso(),
    };
    await tx.taskConclusions.insertConfirmation(confirmation);

    const memberIds = await tx.projects.getProjectMemberIds(projectId);
    const initiated = confirmation.result === 'INITIATED';
    if (initiated) {
      await completeInitiationConfirmTaskItem(tx, project.projectSetId, projectId, ctx.actor.id);
    } else {
      await dispatchProjectHalted(tx, ctx, projectId, '未立项');
      if (project.projectSetId) {
        await moveOutOfUnstartedTasks(tx, ctx, project.projectSetId, projectId, '未立项');
      }
    }

    await emitWorkflowFact(tx, ctx, {
      ontologyAction: initiated ? 'confirmInitiation' : 'rejectInitiation',
      objectType: 'Project',
      objectId: projectId,
      action: initiated ? 'INITIATION_CONFIRMED' : 'INITIATION_NOT_INITIATED',
      targetType: 'PROJECT',
      coordinates: { projectSetId: project.projectSetId, projectId },
      reason: confirmation.note ?? undefined,
      publicFact: {
        confirmationId: confirmation.id,
        result: confirmation.result,
        materials: confirmation.materials,
      },
      notify: {
        eventType: 'INITIATION_DECIDED',
        recipientIds: memberIds,
        includeActor: true,
        category: initiated ? 'SYSTEM' : 'PROJECT_SUSPENDED',
        title: initiated ? `立项确认通过：${project.name}` : `立项确认为未立项：${project.name}`,
        content: initiated
          ? '项目已登记为已立项，进入日常管理环节。'
          : `说明：${confirmation.note}`,
        targetUrl: `/projects/${projectId}`,
        refEntityId: projectId,
      },
    });
    return confirmation;
  });
  return { confirmation: row };
}

/** 业务管理员退回立项中的项目 */
export async function returnInitiationProject(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'reason'> },
) {
  const projectId = String(input.projectId);
  const row = await ctx.repos.runInTx(async (tx) => {
    const project = await tx.projects.findProjectByIdForUpdate(projectId);
    if (!project) throw new DomainError('NOT_FOUND', '项目不存在');
    const [progressOf, existing, hasScoring] = await Promise.all([
      loadProjectProgress(tx, [projectId]),
      tx.taskConclusions.listByTargets('PROJECT', [projectId]),
      hasScoringExecution(tx, projectId),
    ]);
    const plan = planInitiationTermination({
      projectId,
      progress: progressOf(projectId),
      existing,
      hasScoring,
      result: 'RETURNED',
      reason: input.body.reason,
    });
    const confirmation: Confirmation = {
      ...plan,
      id: crypto.randomUUID(),
      registeredBy: ctx.actor.id,
      registeredAt: nowIso(),
    };
    await tx.taskConclusions.insertConfirmation(confirmation);
    const effects = await dispatchProjectHalted(tx, ctx, projectId, '立项退回');
    const tasksLeft = project.projectSetId
      ? await moveOutOfUnstartedTasks(tx, ctx, project.projectSetId, projectId, '立项退回')
      : 0;
    const memberIds = await tx.projects.getProjectMemberIds(projectId);
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'returnInitiationProject',
      objectType: 'Project',
      objectId: projectId,
      action: 'INITIATION_RETURNED',
      targetType: 'PROJECT',
      coordinates: { projectSetId: project.projectSetId, projectId },
      reason: confirmation.note ?? undefined,
      publicFact: { confirmationId: confirmation.id, ...effects, tasksLeft },
      notify: {
        eventType: 'INITIATION_DECIDED',
        recipientIds: memberIds,
        includeActor: true,
        category: 'PROJECT_SUSPENDED',
        title: `立项已退回：${project.name}`,
        content: `原因：${confirmation.note}`,
        targetUrl: `/projects/${projectId}`,
        refEntityId: projectId,
      },
    });
    return confirmation;
  });
  return { confirmation: row };
}

/** 项目负责人主动撤回立项中的项目 */
export async function withdrawInitiationProject(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'reason'> },
) {
  const projectId = String(input.projectId);
  const row = await ctx.repos.runInTx(async (tx) => {
    const project = await tx.projects.findProjectByIdForUpdate(projectId);
    if (!project) throw new DomainError('NOT_FOUND', '项目不存在');
    const memberRole = await tx.projects.getProjectMemberRole(projectId, ctx.actor.id);
    if (project.ownerId !== ctx.actor.id && memberRole !== 'OWNER') {
      throw new DomainError('FORBIDDEN_ROLE', '仅项目负责人可主动撤回立项项目');
    }
    const [progressOf, existing, hasScoring] = await Promise.all([
      loadProjectProgress(tx, [projectId]),
      tx.taskConclusions.listByTargets('PROJECT', [projectId]),
      hasScoringExecution(tx, projectId),
    ]);
    const plan = planInitiationTermination({
      projectId,
      progress: progressOf(projectId),
      existing,
      hasScoring,
      result: 'WITHDRAWN',
      reason: input.body.reason,
    });
    const confirmation: Confirmation = {
      ...plan,
      id: crypto.randomUUID(),
      registeredBy: ctx.actor.id,
      registeredAt: nowIso(),
    };
    await tx.taskConclusions.insertConfirmation(confirmation);
    const effects = await dispatchProjectHalted(tx, ctx, projectId, '项目负责人撤回');
    const tasksLeft = project.projectSetId
      ? await moveOutOfUnstartedTasks(tx, ctx, project.projectSetId, projectId, '项目负责人撤回')
      : 0;
    const [memberIds, bizAdminIds] = await Promise.all([
      tx.projects.getProjectMemberIds(projectId),
      tx.projects.listActiveBizAdminIds(),
    ]);
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'withdrawInitiationProject',
      objectType: 'Project',
      objectId: projectId,
      action: 'INITIATION_WITHDRAWN',
      targetType: 'PROJECT',
      coordinates: { projectSetId: project.projectSetId, projectId },
      reason: confirmation.note ?? undefined,
      publicFact: { confirmationId: confirmation.id, ...effects, tasksLeft },
      notify: {
        eventType: 'INITIATION_DECIDED',
        recipientIds: [...memberIds, ...bizAdminIds],
        includeActor: true,
        category: 'PROJECT_SUSPENDED',
        title: `项目负责人撤回立项：${project.name}`,
        content: `原因：${confirmation.note}`,
        targetUrl: `/projects/${projectId}`,
        refEntityId: projectId,
      },
    });
    return confirmation;
  });
  return { confirmation: row };
}

/** 查询项目的立项确认与立项终止记录 */
export async function getProjectInitiation(ctx: UseCaseContext, input: { projectId: string }) {
  const projectId = String(input.projectId);
  await assertCanViewProject(ctx.repos, ctx.actor, projectId);
  const rows = (await ctx.repos.taskConclusions.listByTargets('PROJECT', [projectId])).filter(
    (r) => r.kind === 'INITIATION_CONFIRMATION' || r.kind === 'INITIATION_TERMINATION',
  );
  const users = await ctx.repos.users.findUsersByIds([...new Set(rows.map((r) => r.registeredBy))]);
  const names = new Map(users.map((u) => [u.id, u.displayName]));
  return {
    records: rows.map((r) => ({
      ...r,
      registeredByName: names.get(r.registeredBy) ?? null,
    })),
  };
}
