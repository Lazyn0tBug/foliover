/**
 * 线下统一打分表的导出、上传读回与原表下载（DOC-02 §4.3、§8.3 uploadScoreSheet、§9.4）：
 * - 针对单次评审轮次（项目）导出统一打分表（每个评估项一行、每位专家一列，客观项同表展示冻结结果）；
 * - 业务管理员上传填好的统一打分表后，整表原子校验并拆分成每位已填写专家的评分记录；
 * - 原表按内容寻址留存，仅业务管理员与领导可下载（保持盲评隔离）。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { actorRoleOf, can, isScoreBlind } from '../../../domain/src/common/permissions.ts';
import { validateExpertScoreSubmission } from '../../../domain/src/review/execution/scores.ts';
import type { ScoreSheetFileRef } from '../../../domain/src/review/types.ts';
import type { ExpertScoreDTO } from '../../../rubric-core/src/index.ts';
import type { UseCaseContext } from '../context.ts';
import { publishDomainEvent } from '../domain-events.ts';
import { lockExecutionChain } from '../reviews/locks.ts';
import { assertXlsxUpload, type UploadedFile } from '../uploads.ts';

/** 导出本轮项目的线下统一打分表（.xlsx）。 */
export async function exportScoreSheetTemplate(
  ctx: UseCaseContext,
  input: { execId: string },
): Promise<{ fileName: string; workbook: Uint8Array<ArrayBuffer> }> {
  const { repos, services } = ctx;
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');
  if (exec.isRevoked) {
    throw new DomainError('INVALID_STATE_TRANSITION', '该轮评审已作废，不能导出打分表');
  }
  if (exec.lifecycleStatus === 'COMPLETED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '该轮评审已出分，请直接导出评审结果表');
  }

  const activity = await repos.activities.findActivityById(exec.activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '所属评审项不存在');
  const project = await repos.projects.findProjectById(activity.projectId);
  if (!project) throw new DomainError('NOT_FOUND', '所属项目不存在');

  const [assignments, objectiveValues] = await Promise.all([
    repos.executions.listExecutionAssignmentsWithUsers(execId),
    repos.executions.listExecutionObjectiveValues(execId),
  ]);
  const activeExperts = assignments
    .filter((a) => a.status === 'ASSIGNED')
    .map((a) => ({ userId: a.userId, displayName: a.displayName }));
  if (activeExperts.length === 0) {
    throw new DomainError(
      'EXECUTION_NOT_READY',
      '本轮尚未分派有效专家，请先分派后再导出打分表',
      409,
    );
  }

  const workbook = await services.buildOfflineScoreSheetWorkbook({
    executionId: exec.id,
    projectCode: project.projectCode,
    projectName: project.name,
    stageName: activity.stageName,
    activityTitle: activity.title,
    depth: exec.depth,
    sequenceNo: exec.sequenceNo,
    rubric: exec.rubricSnapshot,
    objectiveValues,
    experts: activeExperts,
  });

  const fileName = `线下打分表_${project.projectCode}_第${exec.depth}次.xlsx`;
  return { fileName, workbook };
}

/**
 * 上传本轮项目的线下统一打分表：
 * 整表原子校验（轮次在打分中、专家均在本轮有效名单中、全部主观项满足评分校验），
 * 全部通过后一次性拆分写入每位专家的评审提交记录并留存原表。
 */
export async function uploadScoreSheet(
  ctx: UseCaseContext,
  input: { execId: string; file: UploadedFile | null },
) {
  const { repos, services, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);
  const uploadedFile = assertXlsxUpload(input.file, {
    missing: '请上传线下打分表文件（.xlsx）',
    wrongType: '线下打分表只支持 .xlsx 格式',
  });
  if (uploadedFile.content.byteLength === 0) {
    throw new DomainError('VALIDATION_ERROR', '上传的线下打分表文件为空');
  }
  const configuredMax = Number(await repos.systemConfig.getConfigValue('upload.maxSizeMb', 50));
  const maxSizeMb = Number.isFinite(configuredMax) && configuredMax > 0 ? configuredMax : 50;

  return repos.runInTx(async (tx) => {
    const { exec, activity } = await lockExecutionChain(tx, execId);
    if (exec.isRevoked || exec.lifecycleStatus !== 'SCORING') {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        '只有处于「打分中」且未作废的评审轮次才能上传线下打分表',
      );
    }

    const parsed = await services.parseOfflineScoreSheetWorkbook({
      content: uploadedFile.content,
      expectedExecutionId: exec.id,
      rubric: exec.rubricSnapshot,
    });
    if (parsed.errors.length > 0) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `打分表校验未通过：${parsed.errors.join('；')}`,
        400,
        { errors: parsed.errors },
      );
    }

    const [assignments, existingSubs, project] = await Promise.all([
      tx.executions.listExecutionAssignments(execId),
      tx.executions.listExecutionSubmissions(execId),
      tx.projects.findProjectById(activity.projectId),
    ]);
    const activeByUser = new Map(
      assignments.filter((a) => a.status === 'ASSIGNED').map((a) => [a.userId, a]),
    );
    const existingByUser = new Map(existingSubs.map((s) => [s.expertId, s]));
    const wasAllSubmitted =
      activeByUser.size > 0 && [...activeByUser.keys()].every((id) => existingByUser.has(id));

    // 整表原子校验：任一位专家不合法则整体拒绝、不写库
    const validationErrors: string[] = [];
    const validated: Array<{
      expertId: string;
      displayName: string;
      score: ExpertScoreDTO;
      overwritten: boolean;
    }> = [];

    for (const entry of parsed.entries) {
      const assignment = activeByUser.get(entry.expertId);
      if (!assignment) {
        validationErrors.push(`专家「${entry.displayName}」不在本轮有效分派名单中`);
        continue;
      }
      try {
        const normalized = validateExpertScoreSubmission({
          execution: exec,
          assignment,
          score: entry.score,
        });
        validated.push({
          expertId: entry.expertId,
          displayName: entry.displayName,
          score: normalized,
          overwritten: existingByUser.has(entry.expertId),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '评分校验失败';
        validationErrors.push(`专家「${entry.displayName}」：${msg}`);
      }
    }

    if (validationErrors.length > 0) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `打分表校验未通过：${validationErrors.join('；')}`,
        400,
        { errors: validationErrors },
      );
    }

    const stored = services.saveScoreSheetFile({
      name: uploadedFile.name,
      content: uploadedFile.content,
      maxSizeMb,
    });
    const sheetFile: ScoreSheetFileRef = {
      fileName: stored.fileName,
      fileSize: stored.fileSize,
      checksum: stored.checksum,
      storageUri: stored.storageUri,
      uploadedBy: actor.id,
      uploadedAt: new Date().toISOString(),
    };

    const uploadedExpertIds: string[] = [];
    const overwrittenExpertIds: string[] = [];
    for (const item of validated) {
      const existing = existingByUser.get(item.expertId);
      await tx.executions.upsertExecutionSubmission({
        id: existing?.id ?? crypto.randomUUID(),
        executionId: execId,
        expertId: item.expertId,
        score: item.score,
        overallComment: item.score.overallComment,
        mode: 'UPLOAD',
        sheetFile,
      });
      uploadedExpertIds.push(item.expertId);
      if (item.overwritten) overwrittenExpertIds.push(item.expertId);
    }

    const afterSubs = await tx.executions.listExecutionSubmissions(execId);
    const submittedIds = new Set(afterSubs.map((s) => s.expertId));
    const allSubmitted =
      activeByUser.size > 0 && [...activeByUser.keys()].every((id) => submittedIds.has(id));

    if (allSubmitted && !wasAllSubmitted && project) {
      await publishDomainEvent(tx, {
        type: 'REVIEW_ALL_SUBMITTED',
        notification: {
          recipientIds: await tx.projects.listActiveBizAdminIds(),
          category: 'TODO_COMPLETE',
          title: `待出分：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
          content: '所有有效分配专家的评分已通过线下打分表/在线提交收齐，可以汇总出分。',
          targetUrl: `/activities/${activity.id}`,
          refEntityId: execId,
        },
      });
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'SCORE_SHEET_UPLOADED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      diffSnapshot: {
        fileName: sheetFile.fileName,
        checksum: sheetFile.checksum,
        uploadedExpertIds,
        overwrittenExpertIds,
        allSubmitted,
      },
      clientIp,
    });

    return {
      executionId: execId,
      uploadedCount: uploadedExpertIds.length,
      overwrittenCount: overwrittenExpertIds.length,
      uploadedExpertIds,
      overwrittenExpertIds,
      allSubmitted,
      sheetFile,
    };
  });
}

/** 下载本轮最近上传的线下打分表原件（仅业务管理员与领导可见，保持盲评隔离）。 */
export async function downloadScoreSheetFile(
  ctx: UseCaseContext,
  input: { execId: string },
): Promise<{ fileName: string; content: Uint8Array }> {
  const { repos, services, actor } = ctx;
  if (
    isScoreBlind(actor) ||
    (!can(actor, 'EXECUTION_ORCHESTRATE') && !can(actor, 'DASHBOARD_VIEW'))
  ) {
    throw new DomainError('FORBIDDEN_ROLE', '仅业务管理员与领导可查看线下打分表原件');
  }
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const subs = await repos.executions.listExecutionSubmissions(execId);
  const withSheet = subs
    .filter((s) => s.sheetFile)
    .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  const latest = withSheet[0]?.sheetFile;
  if (!latest) {
    throw new DomainError('NOT_FOUND', '本轮还没有上传过线下打分表');
  }
  const content = services.readScoreSheetFile(latest.storageUri);
  return { fileName: latest.fileName, content };
}
