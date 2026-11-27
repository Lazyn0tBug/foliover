import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runRubricCopilot } from '../../../packages/agent-harness/src/rubric-copilot.ts';
import type { RepositoryBundle, RepositoryContext } from '../../../packages/domain/src/ports/repositories.ts';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { getBackupRoot, getStorageRoot, resolveArtifactDiskPath } from '../../../packages/infrastructure/src/storage.ts';
import type { ScoringRubricSchemaDTO } from '../../../packages/rubric-core/src/types.ts';

const WORKER_ID = `worker-${process.pid}`;

export async function runWorkerTick(repos: RepositoryContext): Promise<void> {
  await recoverZombieJobs(repos);
  await processNextAsyncJob(repos);
  await processOutboxEvents(repos);
}

async function recoverZombieJobs(repos: RepositoryContext): Promise<void> {
  await repos.jobs.recoverZombieJobs(10);
}

export async function processNextAsyncJob(repos: RepositoryContext): Promise<boolean> {
  const claimed = await repos.jobs.claimNextPendingJob(WORKER_ID);
  if (!claimed) return false;

  try {
    const payload = JSON.parse(claimed.payloadJson) as Record<string, any>;
    let result: unknown = {};

    if (claimed.jobType === 'RUBRIC_IMPORT') {
      const skillId = String(payload.skillId);
      const extractedText = String(payload.extractedText ?? '');
      const currentSchema = payload.currentSchemaJson as ScoringRubricSchemaDTO;
      const currentSop = String(payload.currentSopMarkdown ?? '');
      const traceId = String(payload.traceId ?? crypto.randomUUID());

      const copilotRes = await runRubricCopilot({
        repos,
        skillId,
        traceId,
        actorId: claimed.createdBy ?? '',
        message: `请将以下上传的旧评审表内容整理并转换为完整的 100 分评审表草稿与评分说明：\n【旧表原文】\n${extractedText.slice(0, 12000)}`,
        currentSchemaJson: currentSchema,
        currentSopMarkdown: currentSop,
      });

      result = {
        status: copilotRes.status,
        traceRecordId: copilotRes.traceRecordId,
        assistantMessage: copilotRes.assistantMessage,
        schemaJson: copilotRes.output?.schemaJson ?? currentSchema,
        sopMarkdown: copilotRes.output?.sopMarkdown ?? currentSop,
        errors: copilotRes.errors,
      };
    } else if (claimed.jobType === 'BACKUP_RUN') {
      result = await performBackup(repos);
    } else if (claimed.jobType === 'ARTIFACT_GC') {
      result = await performArtifactGc(repos, String(payload.traceId ?? crypto.randomUUID()));
    }

    await repos.jobs.markJobSucceeded(claimed.id, result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '后台任务执行失败';
    const retryable = claimed.attempts + 1 < claimed.maxAttempts;
    await repos.jobs.markJobFailedOrRetry(claimed.id, retryable, msg);
    logger.error({ jobId: claimed.id, jobType: claimed.jobType, err: msg }, 'Async job failed');
  }

  return true;
}

export async function performBackup(
  repos: RepositoryContext,
): Promise<{ backupFile: string; createdAt: string; artifactCount: number }> {
  const backupRoot = getBackupRoot();
  const dbBackupDir = path.join(backupRoot, 'db');
  const artBackupDir = path.join(backupRoot, 'artifacts');
  fs.mkdirSync(dbBackupDir, { recursive: true });
  fs.mkdirSync(artBackupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const ext = repos.maintenance.backupFileExtension;
  const backupFile = path.join(dbBackupDir, `foliover_${stamp}${ext}`);
  await repos.maintenance.backupDatabaseSnapshot(backupFile);

  // Sync physical artifacts incrementally
  const srcArt = path.join(getStorageRoot(), 'artifacts');
  let artifactCount = 0;
  if (fs.existsSync(srcArt)) {
    fs.cpSync(srcArt, artBackupDir, { recursive: true, force: false });
    const countFiles = (dir: string): number => {
      let n = 0;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) n += countFiles(path.join(dir, entry.name));
        else n++;
      }
      return n;
    };
    artifactCount = countFiles(srcArt);
  }

  // Keep latest 14 backups
  const files = fs
    .readdirSync(dbBackupDir)
    .filter((f) => f.endsWith(ext))
    .sort()
    .reverse();
  for (const old of files.slice(14)) {
    fs.rmSync(path.join(dbBackupDir, old), { force: true });
  }

  return { backupFile, createdAt: new Date().toISOString(), artifactCount };
}

export async function performArtifactGc(repos: RepositoryContext, traceId: string): Promise<{ deletedCount: number }> {
  const orphans = await repos.artifacts.listOrphanArtifactsOlderThanDays(7);

  let deletedCount = 0;
  for (const item of orphans) {
    await repos.runInTx(async (tx) => {
      await tx.artifacts.deleteArtifactById(item.id);
      await tx.audit.recordAuditLog({
        traceId,
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'ARTIFACT_GC',
        targetType: 'ARTIFACT',
        targetId: item.id,
        reason: '超过 7 天未被任何评审选用的孤儿附件自动清理',
        diffSnapshot: { fileName: item.fileName, fileHash: item.fileHash },
      });
    });

    const refCount = await repos.artifacts.countArtifactsByFileHash(item.fileHash);
    if (refCount === 0) {
      try {
        const diskPath = resolveArtifactDiskPath(item.storageUri);
        if (fs.existsSync(diskPath)) fs.rmSync(diskPath, { force: true });
      } catch {
        // ignore safe removal error
      }
    }
    deletedCount++;
  }
  return { deletedCount };
}

export async function processOutboxEvents(repos: RepositoryContext): Promise<number> {
  const events = await repos.jobs.fetchUnprocessedOutboxEvents(20);

  let processed = 0;
  for (const ev of events) {
    try {
      const payload = JSON.parse(ev.payloadJson) as Record<string, any>;
      await repos.runInTx(async (tx) => {
        await dispatchNotificationsForEvent(tx, ev.eventType, payload);
        await tx.jobs.markOutboxProcessed(ev.id);
      });
      processed++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'outbox error';
      await repos.jobs.markOutboxAttemptFailed(ev.id, msg);
    }
  }
  return processed;
}

async function dispatchNotificationsForEvent(
  tx: RepositoryBundle,
  eventType: string,
  payload: Record<string, any>,
): Promise<void> {
  const bizAdminIds = await tx.process.listActiveBizAdminIds();

  const insertNotification = async (
    recipientId: string,
    category: string,
    title: string,
    content: string,
    targetUrl: string,
    refEntityId?: string,
  ) => {
    await tx.jobs.insertNotification({
      id: crypto.randomUUID(),
      recipientId,
      category,
      title,
      content,
      targetUrl,
      refEntityId: refEntityId ?? null,
    });
  };

  switch (eventType) {
    case 'NODE_SUBMITTED': {
      for (const admId of bizAdminIds) {
        await insertNotification(
          admId,
          'TODO_START_ROUND',
          `待发起评审：${payload.projectName} · ${payload.stageName}`,
          '项目节点已提交评审，请分配专家并选择材料发起评审。',
          `/projects/${payload.projectId}`,
          payload.nodeId,
        );
      }
      break;
    }
    case 'NODE_COMPLETED': {
      for (const uid of await tx.process.getProjectMemberIds(payload.projectId)) {
        await insertNotification(
          uid,
          'NODE_COMPLETED',
          payload.projectCompleted ? `项目已完成：${payload.projectName}` : `节点已完成：${payload.projectName} · ${payload.stageName}`,
          payload.projectCompleted ? '所有阶段评审已全部完成。' : '当前节点已通过，项目推进至下一节点。',
          `/projects/${payload.projectId}`,
          payload.projectId,
        );
      }
      break;
    }
    case 'ROUND_STARTED': {
      for (const expId of (payload.expertIds as string[]) ?? []) {
        await insertNotification(
          expId,
          'TODO_SCORE',
          `待打分：${payload.projectName} · ${payload.taskTitle}（第 ${payload.roundNo} 次）`,
          '您已被分配参与本次评审，请下载材料并在规定标准下独立打分。',
          `/rounds/${payload.roundId}/score`,
          payload.roundId,
        );
      }
      break;
    }
    case 'SUBMISSION_SUBMITTED': {
      if (payload.allSubmitted) {
        for (const admId of bizAdminIds) {
          await insertNotification(
            admId,
            'TODO_COMPLETE',
            `待出分：${payload.projectName} · ${payload.taskTitle}（第 ${payload.roundNo} 次）`,
            '所有分配专家均已提交评分，请执行「出分」计算最终成绩。',
            `/rounds/${payload.roundId}/manage`,
            payload.roundId,
          );
        }
      }
      break;
    }
    case 'SUBMISSION_RETURNED': {
      await insertNotification(
        payload.expertId,
        'SUBMISSION_RETURNED',
        `评分被退回修改：${payload.projectName} · ${payload.taskTitle}`,
        `退回原因：${payload.reason}`,
        `/rounds/${payload.roundId}/score`,
        payload.roundId,
      );
      break;
    }
    case 'EXPERT_REPLACED': {
      await insertNotification(
        payload.oldExpertId,
        'EXPERT_REPLACED',
        `评审任务已调离：${payload.projectName} · ${payload.taskTitle}`,
        `原因：${payload.reason}`,
        `/projects/${payload.projectId}`,
        payload.roundId,
      );
      await insertNotification(
        payload.newExpertId,
        'TODO_SCORE',
        `待打分（替补分配）：${payload.projectName} · ${payload.taskTitle}（第 ${payload.roundNo} 次）`,
        '您已被替补分配参与本次评审，请下载材料并完成打分。',
        `/rounds/${payload.roundId}/score`,
        payload.roundId,
      );
      break;
    }
    case 'ROUND_COMPLETED': {
      for (const uid of await tx.process.getProjectMemberIds(payload.projectId)) {
        await insertNotification(
          uid,
          'ROUND_COMPLETED',
          `评审结果已出：${payload.projectName} · ${payload.taskTitle}（${payload.isPassed ? '合格' : '不合格'}）`,
          `最终得分 ${payload.finalScore} 分（合格线 ${payload.passScore} 分）。`,
          `/rounds/${payload.roundId}/result`,
          payload.roundId,
        );
      }
      break;
    }
    case 'ROUND_VOIDED': {
      const recipients = new Set<string>([
        ...(await tx.process.getProjectMemberIds(payload.projectId)),
        ...((payload.expertIds as string[]) ?? []),
      ]);
      for (const uid of recipients) {
        await insertNotification(
          uid,
          'ROUND_VOIDED',
          `评审结果已撤回：${payload.projectName} · ${payload.taskTitle}（第 ${payload.roundNo} 次）`,
          `本次评审已作废且不计次数。原因：${payload.reason}`,
          `/projects/${payload.projectId}`,
          payload.roundId,
        );
      }
      break;
    }
    case 'PROJECT_SUSPENDED': {
      for (const uid of await tx.process.getProjectMemberIds(payload.projectId)) {
        await insertNotification(
          uid,
          'PROJECT_SUSPENDED',
          `项目中止推进：${payload.projectName}`,
          '某项评审达到最多次数仍不合格，项目已中止推进。',
          `/projects/${payload.projectId}`,
          payload.projectId,
        );
      }
      break;
    }
    case 'PROJECT_RESUMED': {
      for (const uid of await tx.process.getProjectMemberIds(payload.projectId)) {
        await insertNotification(
          uid,
          'PROJECT_RESUMED',
          `项目恢复推进：${payload.projectName}`,
          '评审结果已撤回，项目恢复为进行中状态，可重新发起评审。',
          `/projects/${payload.projectId}`,
          payload.projectId,
        );
      }
      break;
    }
  }
}

export async function maybeEnqueueDailyMaintenance(
  repos: RepositoryContext,
  now: Date = new Date(),
): Promise<{ backupEnqueued: boolean; gcEnqueued: boolean; scheduledDate: string }> {
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (process.env.DAILY_MAINTENANCE_ENABLED === 'false') {
    return { backupEnqueued: false, gcEnqueued: false, scheduledDate: todayKey };
  }

  const rawHour = Number(process.env.MAINTENANCE_CRON_HOUR ?? 2);
  const cronHour = Number.isFinite(rawHour) ? Math.min(23, Math.max(0, Math.floor(rawHour))) : 2;
  if (now.getHours() < cronHour) {
    return { backupEnqueued: false, gcEnqueued: false, scheduledDate: todayKey };
  }

  let backupEnqueued = false;
  let gcEnqueued = false;

  await repos.runInTx(async (tx) => {
    const [lastBackupDate, lastGcDate] = await Promise.all([
      tx.admin.getConfigValue<string>('maintenance.lastAutoBackupDate', ''),
      tx.admin.getConfigValue<string>('maintenance.lastAutoGcDate', ''),
    ]);

    if (lastBackupDate !== todayKey) {
      await tx.admin.upsertConfig('maintenance.lastAutoBackupDate', todayKey, null);
      await tx.jobs.enqueueJob(
        'BACKUP_RUN',
        { traceId: crypto.randomUUID(), source: 'DAILY_CRON', scheduledDate: todayKey },
        null,
      );
      backupEnqueued = true;
    }

    if (lastGcDate !== todayKey) {
      await tx.admin.upsertConfig('maintenance.lastAutoGcDate', todayKey, null);
      await tx.jobs.enqueueJob(
        'ARTIFACT_GC',
        { traceId: crypto.randomUUID(), source: 'DAILY_CRON', scheduledDate: todayKey },
        null,
      );
      gcEnqueued = true;
    }
  });

  if (backupEnqueued || gcEnqueued) {
    logger.info({ scheduledDate: todayKey, backupEnqueued, gcEnqueued }, 'Daily maintenance cron enqueued jobs');
  }

  return { backupEnqueued, gcEnqueued, scheduledDate: todayKey };
}

let workerTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let stopRequested = false;
let activeTickPromise: Promise<void> | null = null;

async function executeScheduledTick(repos: RepositoryContext): Promise<void> {
  if (stopRequested || activeTickPromise) return;
  const promise = (async () => {
    try {
      await maybeEnqueueDailyMaintenance(repos);
      await runWorkerTick(repos);
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Worker tick error');
    } finally {
      activeTickPromise = null;
    }
  })();
  activeTickPromise = promise;
  await promise;
}

export function startWorkerLoop(repos: RepositoryContext): void {
  if (workerTimer) return;
  stopRequested = false;
  workerTimer = setInterval(() => {
    void executeScheduledTick(repos);
  }, 1500);

  // Schedule periodic check on startup
  startupTimer = setTimeout(() => {
    startupTimer = null;
    void executeScheduledTick(repos);
  }, 300);
}

export async function stopWorkerLoop(): Promise<void> {
  stopRequested = true;
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
  if (activeTickPromise) {
    await activeTickPromise;
  }
}

