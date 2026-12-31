/**
 * 研发中止的登记（DOC-02 §6.1）：评审结果不决定结局，业务管理员根据评审意见与规则判断，
 * 决定中止的在项目上登记。登记后：准备中的那一次作废，没有结论的评审项关闭，项目不再进入之后
 * 开始的任务（还没有开始的任务移出本项目）。研发中止登记不可撤销。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import { planTermination } from '../../domain/src/research/termination.ts';
import { isContainerTask } from '../../domain/src/tasks/progress.ts';
import type { Confirmation } from '../../domain/src/tasks/confirmations.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { loadProjectProgress } from './projects.ts';
import { assertCanViewProject, uniqueIds } from './review-shared.ts';
import { loadProjectMaterials } from './review-confirmations.ts';
import { publishDomainEvent } from './domain-events.ts';
import { dispatchProjectHalted, dispatchProjectRemoved } from './task-executors.ts';

const TERMINATION_REASON = '研发中止';
const nowIso = () => new Date().toISOString();

async function lockProject(tx: RepositoryBundle, projectId: string) {
  const project = await tx.projects.findProjectByIdForUpdate(projectId);
  if (!project) throw new DomainError('NOT_FOUND', '项目不存在');
  return project;
}

/** 还没有开始的任务移出本项目，返回涉及的任务数 */
export async function moveOutOfUnstartedTasks(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  projectSetId: string,
  projectId: string,
  reason = TERMINATION_REASON,
): Promise<number> {
  const [tasks, items] = await Promise.all([
    tx.tasks.listTasks(projectSetId),
    tx.tasks.listTaskItems(projectSetId),
  ]);
  let count = 0;
  for (const task of tasks) {
    if (isContainerTask(task)) continue;
    const item = items.find((i) => i.taskId === task.id && i.projectId === projectId);
    if (!item) continue;
    if (task.startedAt || item.removedAt || item.completedAt) continue;
    await dispatchProjectRemoved(tx, task, projectId);
    await tx.tasks.updateTaskItem(task.id, projectId, {
      removedAt: nowIso(),
      removedBy: ctx.actor.id,
      removedReason: reason,
    });
    count += 1;
  }
  return count;
}

async function notifyMembers(
  tx: RepositoryBundle,
  projectId: string,
  category: 'PROJECT_SUSPENDED',
  title: string,
  content: string,
) {
  await publishDomainEvent(tx, {
    type: 'PROJECT_TERMINATED',
    notification: {
      recipientIds: await tx.projects.getProjectMemberIds(projectId),
      category,
      title,
      content,
      targetUrl: `/projects/${projectId}`,
      refEntityId: projectId,
    },
  });
}

async function auditTermination(
  tx: RepositoryBundle,
  ctx: UseCaseContext,
  action: string,
  row: Confirmation,
  extra: Record<string, unknown>,
) {
  await tx.audit.recordAuditLog({
    traceId: ctx.traceId,
    actorId: ctx.actor.id,
    actorRole: actorRoleOf(ctx.actor),
    action,
    targetType: 'PROJECT',
    targetId: row.projectId!,
    reason: row.note ?? undefined,
    diffSnapshot: {
      confirmationId: row.id,
      supersedesId: row.supersedesId,
      materials: row.materials,
      ...extra,
    },
    clientIp: ctx.clientIp,
  });
}

/** 登记研发中止 */
export async function registerTermination(
  ctx: UseCaseContext,
  input: { projectId: string; body: ReqBody<'registerTermination'> },
) {
  const projectId = String(input.projectId);
  const row = await ctx.repos.runInTx(async (tx) => {
    const project = await lockProject(tx, projectId);
    const [progressOf, allProjectConfirmations, activities, materials] = await Promise.all([
      loadProjectProgress(tx, [projectId]),
      tx.taskConclusions.listByTargets('PROJECT', [projectId]),
      tx.activities.listActivitiesByProject(projectId),
      loadProjectMaterials(tx, projectId, uniqueIds(input.body.materialIds)),
    ]);
    const existing = allProjectConfirmations.filter((r) => r.kind === 'RESEARCH_TERMINATION');
    const executions = await tx.executions.listExecutionSummariesByActivityIds(
      activities.map((a) => a.id),
    );
    const plan = planTermination({
      projectId,
      progress: progressOf(projectId),
      existing,
      hasScoring: executions.some((e) => !e.isRevoked && e.lifecycleStatus === 'SCORING'),
      reason: input.body.reason,
      materials,
    });
    const confirmation: Confirmation = {
      ...plan,
      id: crypto.randomUUID(),
      registeredBy: ctx.actor.id,
      registeredAt: nowIso(),
    };
    await tx.taskConclusions.insertConfirmation(confirmation);
    const effects = await dispatchProjectHalted(tx, ctx, projectId, TERMINATION_REASON);
    const tasksLeft = project.projectSetId
      ? await moveOutOfUnstartedTasks(tx, ctx, project.projectSetId, projectId)
      : 0;
    await notifyMembers(
      tx,
      projectId,
      'PROJECT_SUSPENDED',
      `项目研发中止：${project.name}`,
      `原因：${confirmation.note}`,
    );
    await auditTermination(tx, ctx, 'RESEARCH_TERMINATED', confirmation, {
      ...effects,
      tasksLeft,
    });
    return confirmation;
  });
  return { confirmation: row };
}

/** 项目的研发中止登记，按登记时间排好；项目可见的人都能看 */
export async function listProjectTerminations(ctx: UseCaseContext, input: { projectId: string }) {
  const projectId = String(input.projectId);
  await assertCanViewProject(ctx.repos, ctx.actor, projectId);
  const rows = (await ctx.repos.taskConclusions.listByTargets('PROJECT', [projectId])).filter(
    (r) => r.kind === 'RESEARCH_TERMINATION',
  );
  const users = await ctx.repos.users.findUsersByIds([...new Set(rows.map((r) => r.registeredBy))]);
  const names = new Map(users.map((u) => [u.id, u.displayName]));
  const superseded = new Set(rows.map((r) => r.supersedesId).filter(Boolean));
  return {
    terminated: rows.some((r) => r.result === 'TERMINATED' && !superseded.has(r.id)),
    records: rows.map((r) => ({
      ...r,
      registeredByName: names.get(r.registeredBy) ?? null,
      superseded: superseded.has(r.id),
    })),
  };
}
