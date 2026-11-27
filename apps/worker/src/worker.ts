import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runRubricCopilot } from '../../../packages/agent-harness/src/rubric-copilot.ts';
import { type DbClient, withTransaction } from '../../../packages/db/src/schema.ts';
import { recordAuditLog } from '../../../packages/infrastructure/src/audit.ts';
import { logger } from '../../../packages/infrastructure/src/logger.ts';
import { getBackupRoot, getStorageRoot, resolveArtifactDiskPath } from '../../../packages/infrastructure/src/storage.ts';
import type { ScoringRubricSchemaDTO } from '../../../packages/rubric-core/src/types.ts';

const WORKER_ID = `worker-${process.pid}`;

export async function runWorkerTick(db: DbClient): Promise<void> {
  recoverZombieJobs(db);
  await processNextAsyncJob(db);
  processOutboxEvents(db);
}

function recoverZombieJobs(db: DbClient): void {
  db.prepare(
    `UPDATE async_job
     SET status = 'PENDING', locked_at = NULL, locked_by = NULL, heartbeat_at = NULL, updated_at = datetime('now')
     WHERE status = 'RUNNING'
       AND heartbeat_at IS NOT NULL
       AND datetime(heartbeat_at) < datetime('now', '-10 minutes')
       AND attempts < max_attempts`,
  ).run();

  db.prepare(
    `UPDATE async_job
     SET status = 'FAILED', last_error = '任务心跳超时被回收', updated_at = datetime('now')
     WHERE status = 'RUNNING'
       AND heartbeat_at IS NOT NULL
       AND datetime(heartbeat_at) < datetime('now', '-10 minutes')
       AND attempts >= max_attempts`,
  ).run();
}

export async function processNextAsyncJob(db: DbClient): Promise<boolean> {
  const claimed = withTransaction(db, () => {
    const next = db
      .prepare(
        `SELECT * FROM async_job
         WHERE status = 'PENDING' AND datetime(run_after) <= datetime('now')
         ORDER BY id ASC LIMIT 1`,
      )
      .get() as
      | {
          id: number;
          job_type: string;
          payload_json: string;
          attempts: number;
          max_attempts: number;
          created_by: string | null;
        }
      | undefined;

    if (!next) return undefined;

    db.prepare(
      `UPDATE async_job
       SET status = 'RUNNING', attempts = attempts + 1, locked_at = datetime('now'), locked_by = ?, heartbeat_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`,
    ).run(WORKER_ID, next.id);

    return next;
  });

  if (!claimed) return false;

  try {
    const payload = JSON.parse(claimed.payload_json) as Record<string, any>;
    let result: unknown = {};

    if (claimed.job_type === 'RUBRIC_IMPORT') {
      const skillId = String(payload.skillId);
      const extractedText = String(payload.extractedText ?? '');
      const currentSchema = payload.currentSchemaJson as ScoringRubricSchemaDTO;
      const currentSop = String(payload.currentSopMarkdown ?? '');
      const traceId = String(payload.traceId ?? crypto.randomUUID());

      const copilotRes = await runRubricCopilot({
        db,
        skillId,
        traceId,
        actorId: claimed.created_by ?? '',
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
    } else if (claimed.job_type === 'BACKUP_RUN') {
      result = performBackup(db);
    } else if (claimed.job_type === 'ARTIFACT_GC') {
      result = performArtifactGc(db, String(payload.traceId ?? crypto.randomUUID()));
    }

    db.prepare(
      `UPDATE async_job
       SET status = 'SUCCEEDED', result_json = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(JSON.stringify(result), claimed.id);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '后台任务执行失败';
    const retryable = claimed.attempts + 1 < claimed.max_attempts;
    db.prepare(
      `UPDATE async_job
       SET status = ?, last_error = ?, locked_at = NULL, locked_by = NULL, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(retryable ? 'PENDING' : 'FAILED', msg, claimed.id);
    logger.error({ jobId: claimed.id, jobType: claimed.job_type, err: msg }, 'Async job failed');
  }

  return true;
}

export function performBackup(db: DbClient): { backupFile: string; createdAt: string; artifactCount: number } {
  const backupRoot = getBackupRoot();
  const dbBackupDir = path.join(backupRoot, 'db');
  const artBackupDir = path.join(backupRoot, 'artifacts');
  fs.mkdirSync(dbBackupDir, { recursive: true });
  fs.mkdirSync(artBackupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(dbBackupDir, `foliover_${stamp}.sqlite`);
  db.exec(`VACUUM INTO '${backupFile.replace(/'/g, "''")}'`);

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
    .filter((f) => f.endsWith('.sqlite'))
    .sort()
    .reverse();
  for (const old of files.slice(14)) {
    fs.rmSync(path.join(dbBackupDir, old), { force: true });
  }

  return { backupFile, createdAt: new Date().toISOString(), artifactCount };
}

export function performArtifactGc(db: DbClient, traceId: string): { deletedCount: number } {
  const orphans = db
    .prepare(
      `SELECT a.id, a.file_hash, a.storage_uri, a.file_name
       FROM artifact a
       WHERE datetime(a.created_at) < datetime('now', '-7 days')
         AND NOT EXISTS (SELECT 1 FROM review_round_artifact ra WHERE ra.artifact_id = a.id)`,
    )
    .all() as Array<{ id: string; file_hash: string; storage_uri: string; file_name: string }>;

  let deletedCount = 0;
  for (const item of orphans) {
    withTransaction(db, () => {
      db.prepare(`DELETE FROM artifact WHERE id = ?`).run(item.id);
      recordAuditLog(db, {
        traceId,
        actorId: null,
        actorRole: 'SYSTEM',
        action: 'ARTIFACT_GC',
        targetType: 'ARTIFACT',
        targetId: item.id,
        reason: '超过 7 天未被任何评审选用的孤儿附件自动清理',
        diffSnapshot: { fileName: item.file_name, fileHash: item.file_hash },
      });
    });

    const ref = db.prepare(`SELECT COUNT(*) AS cnt FROM artifact WHERE file_hash = ?`).get(item.file_hash) as { cnt: number };
    if (ref.cnt === 0) {
      try {
        const diskPath = resolveArtifactDiskPath(item.storage_uri);
        if (fs.existsSync(diskPath)) fs.rmSync(diskPath, { force: true });
      } catch {
        // ignore safe removal error
      }
    }
    deletedCount++;
  }
  return { deletedCount };
}

export function processOutboxEvents(db: DbClient): number {
  const events = db
    .prepare(`SELECT * FROM domain_event_outbox WHERE processed_at IS NULL ORDER BY id ASC LIMIT 20`)
    .all() as Array<{
    id: number;
    event_type: string;
    aggregate_type: string;
    aggregate_id: string;
    payload_json: string;
  }>;

  let processed = 0;
  for (const ev of events) {
    try {
      const payload = JSON.parse(ev.payload_json) as Record<string, any>;
      withTransaction(db, () => {
        dispatchNotificationsForEvent(db, ev.event_type, payload);
        db.prepare(`UPDATE domain_event_outbox SET processed_at = datetime('now') WHERE id = ?`).run(ev.id);
      });
      processed++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'outbox error';
      db.prepare(`UPDATE domain_event_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?`).run(msg, ev.id);
    }
  }
  return processed;
}

function insertNotification(
  db: DbClient,
  recipientId: string,
  category: string,
  title: string,
  content: string,
  targetUrl: string,
  refEntityId?: string,
) {
  db.prepare(
    `INSERT INTO sys_notification (id, recipient_id, category, title, content, target_url, ref_entity_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(crypto.randomUUID(), recipientId, category, title, content, targetUrl, refEntityId ?? null);
}

function dispatchNotificationsForEvent(db: DbClient, eventType: string, payload: Record<string, any>): void {
  const bizAdmins = db
    .prepare(`SELECT id FROM sys_user WHERE platform_role = 'BIZ_ADMIN' AND status = 'ACTIVE'`)
    .all() as Array<{ id: string }>;

  const getProjectMembers = (projectId: string): string[] => {
    const rows = db.prepare(`SELECT user_id FROM project_member WHERE project_id = ?`).all(projectId) as Array<{ user_id: string }>;
    return rows.map((r) => r.user_id);
  };

  switch (eventType) {
    case 'NODE_SUBMITTED': {
      for (const adm of bizAdmins) {
        insertNotification(
          db,
          adm.id,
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
      for (const uid of getProjectMembers(payload.projectId)) {
        insertNotification(
          db,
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
        insertNotification(
          db,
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
        for (const adm of bizAdmins) {
          insertNotification(
            db,
            adm.id,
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
      insertNotification(
        db,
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
      insertNotification(
        db,
        payload.oldExpertId,
        'EXPERT_REPLACED',
        `评审任务已调离：${payload.projectName} · ${payload.taskTitle}`,
        `原因：${payload.reason}`,
        `/projects/${payload.projectId}`,
        payload.roundId,
      );
      insertNotification(
        db,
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
      for (const uid of getProjectMembers(payload.projectId)) {
        insertNotification(
          db,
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
        ...getProjectMembers(payload.projectId),
        ...((payload.expertIds as string[]) ?? []),
      ]);
      for (const uid of recipients) {
        insertNotification(
          db,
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
      for (const uid of getProjectMembers(payload.projectId)) {
        insertNotification(
          db,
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
      for (const uid of getProjectMembers(payload.projectId)) {
        insertNotification(
          db,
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

let workerTimer: NodeJS.Timeout | null = null;

export function startWorkerLoop(db: DbClient): void {
  if (workerTimer) return;
  let running = false;
  workerTimer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runWorkerTick(db);
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Worker tick error');
    } finally {
      running = false;
    }
  }, 1500);

  // Schedule periodic check every hour for midnight-like daily GC/backup if not run in last 24h
  setTimeout(() => {
    void runWorkerTick(db);
  }, 300);
}

export function stopWorkerLoop(): void {
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
