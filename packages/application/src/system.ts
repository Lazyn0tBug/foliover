import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { maskScoresRecursively } from './admin-shared.ts';
import { performBackup } from './maintenance.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';
import { actorRoleOf, can, isScoreBlind } from '../../domain/src/common/permissions.ts';
import { startLongJob } from './long-jobs.ts';

export async function upsertDictItem(ctx: UseCaseContext, input: { body: ReqBody<'upsertDict'> }) {
  const { repos, actor, traceId, clientIp } = ctx;
  const { dictType, dictCode, dictLabel, sortOrder, extra, isActive } = input.body;
  if (!dictType || !dictCode || !dictLabel) {
    throw new DomainError('VALIDATION_ERROR', '字典类型、编码与名称不能为空');
  }
  const id = crypto.randomUUID();
  await repos.runInTx(async (tx) => {
    await tx.systemConfig.upsertDict({
      id,
      dictType: String(dictType).toUpperCase(),
      dictCode: String(dictCode).trim(),
      dictLabel: String(dictLabel).trim(),
      sortOrder: Number(sortOrder ?? 0),
      extra: (extra ?? {}) as Record<string, unknown>,
      isActive: isActive !== false,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'DICT_CHANGED',
      targetType: 'SYS_DICT',
      targetId: `${dictType}:${dictCode}`,
      diffSnapshot: { dictLabel, isActive: isActive !== false },
      clientIp: clientIp,
    });
  });
  return { saved: true };
}

export async function listConfigs(ctx: UseCaseContext) {
  const { repos } = ctx;
  const rows = await repos.systemConfig.listConfigs();
  return rows;
}

export async function setConfig(
  ctx: UseCaseContext,
  input: { configKey: string; body: ReqBody<'setConfig'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const configKey = String(input.configKey);
  const { value } = input.body;
  if (value === undefined) {
    throw new DomainError('VALIDATION_ERROR', '缺少配置值 value');
  }
  const prev = await repos.systemConfig.getConfigValue<unknown>(configKey, null);

  await repos.runInTx(async (tx) => {
    await tx.systemConfig.upsertConfig(configKey, value, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'CONFIG_CHANGED',
      targetType: 'SYS_CONFIG',
      targetId: configKey,
      diffSnapshot: { before: prev, after: value },
      clientIp: clientIp,
    });
  });

  return { configKey, value };
}

export async function listAuditLogs(
  ctx: UseCaseContext,
  input: { query: QueryInput<'auditLogs'> },
) {
  const { repos, actor } = ctx;
  const q = input.query;
  const action = q.action;
  const targetType = q.targetType;
  const targetId = q.targetId;
  const page = q.page;
  const pageSize = q.pageSize;

  const result = await repos.audit.listAuditLogs({
    action,
    targetType,
    targetId,
    page,
    pageSize,
  });
  const items = result.items.map((item) => {
    // Strictly mask any review score/verdict/comment fields from SYS_ADMIN per DOC-05-API §3.1
    if (
      isScoreBlind(actor) &&
      (item.targetType.startsWith('REVIEW_') ||
        item.action.startsWith('ROUND_') ||
        item.action.startsWith('EXECUTION_') ||
        item.action.startsWith('SUBMISSION_'))
    ) {
      return { ...item, diffSnapshot: maskScoresRecursively(item.diffSnapshot) };
    }
    return item;
  });

  return { items, total: result.total, page, pageSize };
}

export async function getSystemHealth(ctx: UseCaseContext) {
  const { repos, services, actor } = ctx;
  const dbLatencyMs = await repos.maintenance.pingDbLatency();
  const modelEndpoints = await repos.models.listModels();

  if (!can(actor, 'SYSTEM_MONITOR')) {
    return {
      dbStatus: 'OK',
      dbLatencyMs,
      activeModelsCount: modelEndpoints.filter((m) => m.isActive).length,
      modelEndpoints: modelEndpoints.map((m) => ({
        id: m.id,
        displayName: m.displayName,
        priority: m.priority,
        isActive: m.isActive,
        lastTestStatus: m.lastTestStatus ?? null,
      })),
    };
  }

  const { lastBackupAt, diskFreePct } = services.readStorageStatus(
    repos.maintenance.backupFileExtension,
  );

  const backupClientAligned = await repos.maintenance.isBackupClientAligned();

  return {
    dbStatus: 'OK',
    dbLatencyMs,
    backupClientAligned,
    storageEngine: repos.maintenance.storageEngineLabel,
    diskFreePct,
    pendingJobs: 0,
    failedJobs: 0,
    lastBackupAt,
    modelEndpoints: modelEndpoints.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      priority: m.priority,
      isActive: m.isActive,
      lastTestedAt: m.lastTestedAt ?? null,
      lastTestStatus: m.lastTestStatus ?? null,
      lastTestLatencyMs: m.lastTestLatencyMs ?? null,
    })),
  };
}

/**
 * 系统管理员手动备份：与每日自动备份走同一份流程（application/maintenance.ts），审计来源记 MANUAL_TRIGGER。
 * 页面经 startBackupJob 以长任务发起；这里是任务里实际执行的部分。
 */
export async function triggerBackup(ctx: UseCaseContext) {
  const { repos, actor, traceId, clientIp } = ctx;
  const result = await performBackup(ctx);

  await repos.audit.recordAuditLog({
    traceId,
    actorId: actor.id,
    actorRole: actorRoleOf(actor),
    action: 'BACKUP_RUN',
    targetType: 'SYS_BACKUP',
    targetId: result.backupFile,
    diffSnapshot: { source: 'MANUAL_TRIGGER', createdAt: result.createdAt },
    clientIp: clientIp,
  });

  return { backupFile: result.backupFile, createdAt: result.createdAt };
}

/**
 * 发起手动备份长任务：数据库大时备份要几十秒，请求只发起，结果（备份文件名与时间）写在任务里。
 * 同时只允许一个手动备份在执行（不分发起人）。
 */
export async function startBackupJob(ctx: UseCaseContext) {
  return startLongJob(ctx, {
    kind: 'SYSTEM_BACKUP',
    targetId: 'DATABASE',
    initialProgress: { stage: 'BACKING_UP', detail: '正在备份数据库' },
    run: () => triggerBackup(ctx),
  });
}
