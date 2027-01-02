/**
 * 检查确认与通报附件用例（由 checks.ts 拆分，控制单文件长度）。
 */
import crypto from 'node:crypto';
import { acceptanceTestProjectResult } from '../../../domain/src/check/rules.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { can } from '../../../domain/src/common/permissions.ts';
import {
  materialRefsOf,
  normalizeConfirmationNote,
  supersedesFor,
  type Confirmation,
  type ConfirmationKind,
} from '../../../domain/src/tasks/confirmations.ts';
import { isIncomeAuditTask } from '../../../domain/src/tasks/task-kind-spec.ts';
import type { Task } from '../../../domain/src/tasks/tasks.ts';
import type { UseCaseContext } from '../context.ts';
import { loadProjectMaterials } from '../review-confirmations.ts';
import { publishDomainEvent } from '../domain-events.ts';
import { emitWorkflowFact } from '../workflow-fact.ts';

function assertProjectManage(ctx: UseCaseContext, action: string) {
  if (!can(ctx.actor, 'PROJECT_MANAGE')) {
    throw new DomainError('FORBIDDEN_ROLE', `当前账号无权${action}`, 403);
  }
}

export function isSupportedCheckTask(t: Task): boolean {
  return t.taskKind === 'CHECK' || isIncomeAuditTask(t);
}

export function confirmationKindForTask(t: Task): ConfirmationKind {
  if (isIncomeAuditTask(t)) {
    return 'INCOME_AUDIT_CONFIRMATION';
  }
  if (t.checkKind === 'MONTHLY') return 'MONTHLY_CHECK_CONFIRMATION';
  if (t.checkKind === 'ACCEPTANCE_TEST') return 'INITIAL_TEST_CONFIRMATION';
  if (t.checkKind === 'OUTCOME') return 'OUTCOME_CHECK_CONFIRMATION';
  throw new DomainError('VALIDATION_ERROR', '该任务不支持检查确认');
}

export async function notifyProjectMembers(
  ctx: UseCaseContext,
  projectIds: readonly string[],
  input: { kind: string; title: string; body: string; targetType: string; targetId: string },
) {
  if (projectIds.length === 0) return;
  const rows = await ctx.repos.projects.listProjectMemberIdsByProjectIds(projectIds);
  await publishDomainEvent(ctx.repos, {
    type: 'CHECK_CONFIRMED',
    notification: {
      recipientIds: rows.map((r) => r.userId),
      excludeActorId: ctx.actor.id,
      category: 'SYSTEM',
      title: input.title,
      content: input.body,
      targetUrl:
        input.targetType === 'PROJECT'
          ? `/projects/${input.targetId}`
          : `/checks/${input.targetId}`,
      refEntityId: input.targetId,
    },
  });
}

/** 上传或更新月报检查轮次的通报文件/说明 */
export async function uploadRoundBulletin(
  ctx: UseCaseContext,
  input: {
    roundId: string;
    bulletinNote?: string | null;
    file: { name: string; content: Uint8Array } | null;
  },
) {
  assertProjectManage(ctx, '上传月报通报');
  const round = await ctx.repos.checks.findRound(String(input.roundId));
  if (!round) throw new DomainError('NOT_FOUND', '检查轮次不存在');

  const bulletinNote =
    input.bulletinNote !== undefined
      ? normalizeConfirmationNote(input.bulletinNote, '通报说明')
      : undefined;

  let bulletinFile = undefined;
  if (input.file) {
    const maxSizeMb = await ctx.repos.systemConfig.getConfigValue('upload.maxSizeMb', 50);
    const allowedExtensions = await ctx.repos.systemConfig.getConfigValue(
      'upload.allowedExtensions',
      [
        '.pdf',
        '.doc',
        '.docx',
        '.xls',
        '.xlsx',
        '.ppt',
        '.pptx',
        '.txt',
        '.md',
        '.png',
        '.jpg',
        '.jpeg',
        '.zip',
      ],
    );
    const saved = ctx.services.saveMaterialFile({
      name: input.file.name,
      content: input.file.content,
      maxSizeMb,
      allowedExts: allowedExtensions,
    });
    bulletinFile = {
      fileName: saved.fileName,
      storagePath: saved.storagePath,
      mimeType: saved.mimeType,
      fileSize: saved.fileSize,
      checksum: saved.checksum,
      uploadedBy: ctx.actor.id,
      uploadedAt: new Date().toISOString(),
    };
  }

  await ctx.repos.runInTx(async (tx) => {
    const task = await tx.tasks.findTask(round.taskId);
    await tx.checks.updateRoundBulletin(round.id, {
      ...(bulletinNote !== undefined ? { bulletinNote } : {}),
      ...(bulletinFile !== undefined ? { bulletinFile } : {}),
    });
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'updateCheckRoundBulletin',
      objectType: 'CheckRound',
      objectId: round.id,
      action: 'CHECK_ROUND_BULLETIN_UPDATED',
      targetType: 'CHECK_ROUND',
      coordinates: { projectSetId: task?.projectSetId ?? null, taskId: round.taskId },
      publicFact: { fileName: bulletinFile?.fileName ?? null },
    });
  });

  const updated = await ctx.repos.checks.findRound(round.id);
  return { round: updated! };
}

/** 下载月报轮次的通报附件 */
export async function downloadRoundBulletin(ctx: UseCaseContext, input: { roundId: string }) {
  const round = await ctx.repos.checks.findRound(String(input.roundId));
  if (!round || !round.bulletinFile) throw new DomainError('NOT_FOUND', '通报附件不存在');
  const content = ctx.services.readMaterialFile(round.bulletinFile.storagePath);
  if (!content) throw new DomainError('NOT_FOUND', '通报附件文件缺失');
  return {
    fileName: round.bulletinFile.fileName,
    mimeType: round.bulletinFile.mimeType,
    content,
  };
}

/** 确认月报检查轮次（面向整个项目集当月轮次，支持更正） */
export async function confirmMonthlyRound(
  ctx: UseCaseContext,
  input: { roundId: string; body: { note?: string | null; supersedesId?: string | null } },
) {
  assertProjectManage(ctx, '确认月报检查');
  const round = await ctx.repos.checks.findRound(String(input.roundId));
  if (!round) throw new DomainError('NOT_FOUND', '检查轮次不存在');
  const task = await ctx.repos.tasks.findTask(round.taskId);
  if (!task || task.checkKind !== 'MONTHLY') {
    throw new DomainError('VALIDATION_ERROR', '只有月报检查按轮次确认');
  }

  const existing: Confirmation[] = round.confirmedAt
    ? [
        {
          id: round.id,
          kind: 'MONTHLY_CHECK_CONFIRMATION',
          targetType: 'CHECK_ROUND',
          targetId: round.id,
          projectId: null,
          result: 'CONFIRMED',
          basis: null,
          materials: [],
          note: round.bulletinNote,
          supersedesId: null,
          registeredBy: round.confirmedBy ?? '',
          registeredAt: round.confirmedAt,
        },
      ]
    : [];
  const supersedesId = supersedesFor(existing, input.body.supersedesId, '本月月报检查');
  const note = normalizeConfirmationNote(input.body.note, '说明');
  const now = new Date().toISOString();
  const confirmation: Confirmation = {
    id: round.id,
    kind: 'MONTHLY_CHECK_CONFIRMATION',
    targetType: 'CHECK_ROUND',
    targetId: round.id,
    projectId: null,
    result: 'CONFIRMED',
    basis: null,
    materials: [],
    note,
    supersedesId,
    registeredBy: ctx.actor.id,
    registeredAt: now,
  };

  await ctx.repos.runInTx(async (tx) => {
    await tx.checks.confirmRound(round.id, ctx.actor.id, now);
    if (note !== null) {
      await tx.checks.updateRoundBulletin(round.id, { bulletinNote: note });
    }
    const records = await tx.checks.listRecordsByRound(round.id);
    const projectIds = records.map((r) => r.projectId);
    const members =
      projectIds.length > 0 ? await tx.projects.listProjectMemberIdsByProjectIds(projectIds) : [];
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'confirmCheckRound',
      objectType: 'CheckRound',
      objectId: round.id,
      action: 'CHECK_CONFIRMED',
      targetType: 'CHECK_ROUND',
      coordinates: { projectSetId: task.projectSetId, taskId: task.id },
      publicFact: { kind: confirmation.kind, month: round.month, supersedesId },
      notify:
        members.length > 0
          ? {
              eventType: 'CHECK_CONFIRMED',
              recipientIds: members.map((m) => m.userId),
              category: 'SYSTEM',
              title: `${round.month} 月报通报已确认`,
              content: `${round.month} 月报检查结果与通报已确认发布，请查看本项目评价结果。`,
              targetUrl: `/checks/${task.id}`,
              refEntityId: task.id,
            }
          : undefined,
    });
  });

  return { confirmation };
}

/** 按项目确认：初验测试确认、成果检查确认、收入稽核结论登记 */
export async function confirmProjectCheck(
  ctx: UseCaseContext,
  input: {
    taskId: string;
    projectId: string;
    body: {
      result?: string | null;
      materialIds?: string[];
      note?: string | null;
      supersedesId?: string | null;
    };
  },
) {
  assertProjectManage(ctx, '确认检查结果');
  const taskId = String(input.taskId);
  const projectId = String(input.projectId);
  const task = await ctx.repos.tasks.findTask(taskId);
  if (!task || !isSupportedCheckTask(task) || task.checkKind === 'MONTHLY') {
    throw new DomainError('NOT_FOUND', '任务不存在或不支持按项目确认');
  }
  const project = await ctx.repos.projects.findProjectById(projectId);
  if (!project || project.projectSetId !== task.projectSetId) {
    throw new DomainError('NOT_FOUND', '项目不存在');
  }

  const kind = confirmationKindForTask(task);
  let result = 'CONFIRMED';
  if (kind === 'INITIAL_TEST_CONFIRMATION') {
    const [rounds, records, evalItems] = await Promise.all([
      ctx.repos.checks.listRoundsByTask(taskId),
      ctx.repos.checks.listRecordsByTask(taskId),
      ctx.repos.checks.listEvaluationItemsByTask(taskId),
    ]);
    const seqByRound = new Map(rounds.map((r) => [r.id, r.seq]));
    const pRecs = records
      .filter((r) => r.projectId === projectId)
      .map((r) => ({ seq: seqByRound.get(r.roundId) ?? 0, results: r.results }));
    const testResult = acceptanceTestProjectResult(
      pRecs,
      evalItems.filter((e) => e.isActive),
    );
    if (testResult !== 'PASSED') {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        '该项目最近一轮初验测试尚未全部通过，不能登记初验测试确认',
      );
    }
    result = 'PASSED';
  } else if (kind === 'INCOME_AUDIT_CONFIRMATION') {
    const raw = String(input.body.result ?? '')
      .trim()
      .toUpperCase();
    if (raw !== 'MET' && raw !== 'NOT_MET') {
      throw new DomainError('VALIDATION_ERROR', '收入稽核结论须选择「达到约定」或「未达到约定」');
    }
    result = raw;
  }

  const materialIds = [...new Set((input.body.materialIds ?? []).map(String).filter(Boolean))];
  const foundMaterials = await loadProjectMaterials(ctx.repos, projectId, materialIds);

  const existing = (await ctx.repos.taskConclusions.listByTargets('PROJECT', [projectId])).filter(
    (c) => c.kind === kind,
  );
  const supersedesId = supersedesFor(existing, input.body.supersedesId, task.name);
  const note = normalizeConfirmationNote(input.body.note, '说明');
  const now = new Date().toISOString();

  const confirmation: Confirmation = {
    id: crypto.randomUUID(),
    kind,
    targetType: 'PROJECT',
    targetId: projectId,
    projectId,
    taskId,
    result,
    basis: materialIds.length > 0 ? 'SIGNED_MATERIAL' : null,
    materials: materialRefsOf(foundMaterials),
    note,
    supersedesId,
    registeredBy: ctx.actor.id,
    registeredAt: now,
  };

  await ctx.repos.runInTx(async (tx) => {
    await tx.taskConclusions.insertConfirmation(confirmation);
    if (!task.startedAt) {
      await tx.tasks.setTaskStartedAt(taskId, now);
    }
    await tx.tasks.updateTaskItem(taskId, projectId, {
      completedAt: now,
      completedBy: ctx.actor.id,
    });
    const memberIds = await tx.projects.getProjectMemberIds(projectId);
    await emitWorkflowFact(tx, ctx, {
      ontologyAction: 'confirmProjectCheck',
      objectType: 'CheckRecord',
      objectId: projectId,
      action: 'CHECK_CONFIRMED',
      targetType: 'PROJECT',
      coordinates: { projectSetId: project.projectSetId, projectId, taskId },
      publicFact: { taskId, kind, materialCount: materialIds.length, supersedesId },
      sensitiveFact: { result },
      notify:
        memberIds.length > 0
          ? {
              eventType: 'CHECK_CONFIRMED',
              recipientIds: memberIds,
              category: 'SYSTEM',
              title: `${project.name}：${task.name}已确认`,
              content:
                kind === 'INCOME_AUDIT_CONFIRMATION'
                  ? `项目「${project.name}」的收入稽核已登记：${result === 'MET' ? '达到约定' : '未达到约定'}。`
                  : `项目「${project.name}」的${task.name}已确认完成。`,
              targetUrl: `/projects/${projectId}`,
              refEntityId: projectId,
            }
          : undefined,
    });
  });

  return { confirmation };
}
