import type { AuditLogItemRecord } from '../ports/audit.ts';
import {
  anonymizeActorLabel,
  isScoreBlindSensitiveEvent,
  projectFactDetailForViewer,
} from './audit-policy.ts';
import {
  AUDIT_TRANSLATOR_RULES,
  projectNameOf,
  snapStr,
  type AuditRuleDescriptor,
} from './audit-rules.ts';

/**
 * 业务进展审计日志翻译引擎与权限/脱敏过滤管道（DOC-05 §3.6d、DOC-09 §5.6）：
 * - 底层读取完整 `business_audit_log`，在此做声明式分级、可见性隔离、专家匿名化、分数盲视与业务人话翻译；
 * - 纯函数设计，无数据库依赖，便于全角色越权与脱敏场景单测。
 */

export type AuditEventTier = 'MILESTONE' | 'OPERATION' | 'GOVERNANCE';
export type AuditEventVisibility = 'PARTICIPANTS' | 'AFTER_CONFIRMATION' | 'BIZ_ADMIN_ONLY';
export type AuditEventCategory =
  | 'PROJECT'
  | 'TASK'
  | 'REVIEW'
  | 'CHECK'
  | 'MATERIAL'
  | 'DELIVERY'
  | 'GOVERNANCE';
export type AuditViewerMode = 'BIZ_ADMIN' | 'LEADER' | 'SYS_ADMIN' | 'PROJECT_MEMBER';

export interface AuditTargetLink {
  label: string;
  route: string;
}

export interface BusinessAuditEvent {
  id: number;
  createdAt: string;
  action: string;
  ontologyAction: string | null;
  objectType: string | null;
  tier: AuditEventTier;
  category: AuditEventCategory;
  headline: string;
  summary: string | null;
  actorLabel: string;
  target: AuditTargetLink | null;
  projectSetId: string | null;
  projectId: string | null;
  taskId: string | null;
  /** 仅业务管理员与系统管理员（脱敏后）可见；项目人员不返回原始明细 */
  rawDetail?: Record<string, unknown>;
}

export interface AuditEntityLookup {
  projects: ReadonlyMap<string, { name: string; code?: string }>;
  projectSets: ReadonlyMap<string, { name: string }>;
  reviews: ReadonlyMap<string, { title: string; code?: string }>;
  tasks: ReadonlyMap<string, { name: string }>;
  /** 已确认的评审执行 ID（用于 AFTER_CONFIRMATION 可见性判断） */
  confirmedExecutionIds: ReadonlySet<string>;
}

export { AUDIT_TRANSLATOR_RULES, type AuditRuleDescriptor };

function targetLinkOf(
  entry: AuditLogItemRecord,
  lookup: AuditEntityLookup,
): AuditTargetLink | null {
  if (entry.projectId) {
    const p = lookup.projects.get(entry.projectId);
    return { label: p?.name ?? '查看项目', route: `/projects/${entry.projectId}` };
  }
  if (entry.targetType === 'REVIEW') {
    const r = lookup.reviews.get(entry.targetId);
    return { label: r?.title ?? '查看评审', route: `/reviews/${entry.targetId}` };
  }
  if (entry.projectSetId) {
    const ps = lookup.projectSets.get(entry.projectSetId);
    return { label: ps?.name ?? '查看项目集', route: `/project-sets/${entry.projectSetId}/tasks` };
  }
  return null;
}

const OBJECT_TYPE_CATEGORY: Record<string, AuditEventCategory> = {
  Project: 'PROJECT',
  ProjectSet: 'PROJECT',
  Task: 'TASK',
  MetaTask: 'TASK',
  Review: 'REVIEW',
  ReviewRound: 'REVIEW',
  ReviewItem: 'REVIEW',
  Score: 'REVIEW',
  CheckRound: 'CHECK',
  CheckRecord: 'CHECK',
  Material: 'MATERIAL',
  Capability: 'DELIVERY',
  Achievement: 'DELIVERY',
};

function defaultRuleFor(entry: AuditLogItemRecord): AuditRuleDescriptor {
  const isGovernance =
    entry.targetType.startsWith('SYS_') ||
    entry.targetType.endsWith('_TEMPLATE') ||
    entry.targetType === 'REVIEW_MODEL' ||
    entry.targetType === 'RUBRIC' ||
    entry.targetType === 'AI_MODEL_CONFIG' ||
    entry.targetType === 'EXPERT_GROUP' ||
    entry.targetType === 'COMMON_FLOW';
  const category: AuditEventCategory = isGovernance
    ? 'GOVERNANCE'
    : ((entry.objectType ? OBJECT_TYPE_CATEGORY[entry.objectType] : undefined) ?? 'TASK');
  return {
    tier: isGovernance ? 'GOVERNANCE' : 'OPERATION',
    category,
    visibility: 'BIZ_ADMIN_ONLY',
    label: entry.ontologyAction ?? entry.action,
  };
}

function executionIdOf(entry: AuditLogItemRecord): string | null {
  if (
    entry.objectType === 'ReviewRound' ||
    entry.targetType === 'REVIEW_EXECUTION' ||
    entry.targetType === 'REVIEW_ROUND'
  ) {
    return entry.targetId;
  }
  return snapStr(entry.fact?.public, 'executionId') ?? snapStr(entry.diffSnapshot, 'executionId');
}

function isVisibleToViewer(
  entry: AuditLogItemRecord,
  rule: AuditRuleDescriptor,
  viewer: AuditViewerMode,
  lookup: AuditEntityLookup,
): boolean {
  if (viewer === 'BIZ_ADMIN' || viewer === 'SYS_ADMIN') return true;
  if (rule.tier === 'GOVERNANCE' || entry.targetType.startsWith('SYS_')) return false;
  if (rule.visibility === 'AFTER_CONFIRMATION') {
    const execId = executionIdOf(entry);
    return execId !== null && lookup.confirmedExecutionIds.has(execId);
  }
  if (viewer === 'LEADER') {
    if (rule.visibility === 'BIZ_ADMIN_ONLY') {
      return entry.action === 'PROJECT_SET_CREATED' || entry.action === 'REVIEW_CREATED';
    }
    return true;
  }
  return rule.visibility !== 'BIZ_ADMIN_ONLY';
}

export function filterAndTranslateAuditLogs(
  entries: readonly AuditLogItemRecord[],
  viewer: AuditViewerMode,
  lookup: AuditEntityLookup,
  options?: {
    tier?: AuditEventTier;
    redactScoreDetail?: (detail: Record<string, unknown>) => Record<string, unknown>;
  },
): BusinessAuditEvent[] {
  const out: BusinessAuditEvent[] = [];
  for (const entry of entries) {
    const rule = AUDIT_TRANSLATOR_RULES[entry.action] ?? defaultRuleFor(entry);
    if (options?.tier && rule.tier !== options.tier) continue;
    if (!isVisibleToViewer(entry, rule, viewer, lookup)) continue;

    const formatted = rule.format?.(entry, lookup, viewer);
    const pName = projectNameOf(entry, lookup);
    const headline = formatted?.headline ?? `${pName ? `项目「${pName}」` : ''}${rule.label}`;
    const isScoreBlindSensitive = isScoreBlindSensitiveEvent(entry, rule);
    const summary =
      viewer === 'SYS_ADMIN' && isScoreBlindSensitive
        ? null
        : formatted?.summary !== undefined
          ? formatted.summary
          : (entry.reason ?? null);

    const rawDetail = projectFactDetailForViewer(entry, viewer, {
      isScoreBlindSensitive,
      redactLegacyDetail: options?.redactScoreDetail,
    });

    out.push({
      id: entry.id,
      createdAt: entry.createdAt,
      action: entry.action,
      ontologyAction: entry.ontologyAction ?? null,
      objectType: entry.objectType ?? null,
      tier: rule.tier,
      category: rule.category,
      headline,
      summary,
      actorLabel: anonymizeActorLabel(entry, rule, viewer),
      target: targetLinkOf(entry, lookup),
      projectSetId: entry.projectSetId ?? null,
      projectId: entry.projectId ?? null,
      taskId: entry.taskId ?? null,
      ...(rawDetail !== undefined ? { rawDetail } : {}),
    });
  }
  return out;
}
