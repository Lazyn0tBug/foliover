import type { AuditFactPayload, AuditLogItemRecord } from '../ports/audit.ts';
import type { AuditRuleDescriptor } from './audit-rules.ts';
import type { AuditViewerMode } from './audit-translator.ts';

/**
 * 统一审计权限与确定性脱敏策略内核（DOC-04 §3.4、DOC-10 §5.5）：
 * 优先按受控结构化事实 `{ public, sensitive? }` 确定性裁剪敏感分区，
 * 避免散落在多处用正则猜测字段名；对 `SYS_ADMIN` 采用 fail-closed（默认永不透出 `sensitive`）。
 */

export function hasStructuredFact(fact: AuditFactPayload | undefined): boolean {
  if (!fact) return false;
  return (
    (fact.public !== undefined && Object.keys(fact.public).length > 0) ||
    (fact.sensitive !== undefined && Object.keys(fact.sensitive).length > 0)
  );
}

/** 判定该事件对系统管理员（成绩盲视）是否属于敏感评审/检查事件 */
export function isScoreBlindSensitiveEvent(
  entry: AuditLogItemRecord,
  rule: AuditRuleDescriptor,
): boolean {
  return (
    rule.category === 'REVIEW' ||
    rule.category === 'CHECK' ||
    entry.objectType === 'Review' ||
    entry.objectType === 'ReviewRound' ||
    entry.objectType === 'ReviewItem' ||
    entry.objectType === 'Score' ||
    entry.objectType === 'CheckRecord' ||
    entry.objectType === 'CheckRound' ||
    entry.targetType.startsWith('REVIEW_') ||
    entry.targetType.startsWith('CHECK_') ||
    entry.action.startsWith('ROUND_') ||
    entry.action.startsWith('EXECUTION_') ||
    entry.action.startsWith('SUBMISSION_')
  );
}

/** 按观看者角色对操作人做统一匿名化（兼容复合角色如 EXPERT+MEMBER） */
export function anonymizeActorLabel(
  entry: AuditLogItemRecord,
  rule: AuditRuleDescriptor,
  viewer: AuditViewerMode,
): string {
  if (!entry.actorId || entry.actorName === 'SYSTEM') return '系统';
  const roles = entry.actorRole.split('+');
  const isExpertActor =
    rule.anonymizeExpert === true || (roles.includes('EXPERT') && !roles.includes('BIZ_ADMIN'));
  if (isExpertActor && viewer !== 'BIZ_ADMIN') return '评审专家';
  return entry.actorName;
}

/**
 * 确定性投影结构化事实 `{ public, sensitive? }`：
 * - BIZ_ADMIN：完整合并 `{ ...public, ...sensitive }`；
 * - SYS_ADMIN：若属于盲视敏感事件，确定性丢弃 `sensitive`，仅保留 `public`；
 * - LEADER / PROJECT_MEMBER：不在 feed 中暴露原始 `rawDetail`（返回 undefined）。
 */
export function projectFactDetailForViewer(
  entry: AuditLogItemRecord,
  viewer: AuditViewerMode,
  opts: {
    isScoreBlindSensitive: boolean;
    redactLegacyDetail?: (detail: Record<string, unknown>) => Record<string, unknown>;
  },
): Record<string, unknown> | undefined {
  if (viewer !== 'BIZ_ADMIN' && viewer !== 'SYS_ADMIN') return undefined;

  if (hasStructuredFact(entry.fact)) {
    const pub = entry.fact.public ?? {};
    // Fail-closed：SYS_ADMIN 永不透出任何结构化事实的 sensitive 分区
    if (viewer === 'SYS_ADMIN') {
      return { ...pub };
    }
    return { ...pub, ...entry.fact.sensitive };
  }

  // 兼容未迁移至 fact_json 的旧记录
  if (viewer === 'BIZ_ADMIN') return entry.diffSnapshot;
  if (opts.isScoreBlindSensitive) {
    return opts.redactLegacyDetail ? opts.redactLegacyDetail(entry.diffSnapshot) : undefined;
  }
  return entry.diffSnapshot;
}
