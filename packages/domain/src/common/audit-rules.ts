import type { AuditLogItemRecord } from '../ports/audit.ts';
import type {
  AuditEntityLookup,
  AuditEventCategory,
  AuditEventTier,
  AuditEventVisibility,
  AuditViewerMode,
} from './audit-translator.ts';

export interface AuditRuleDescriptor {
  tier: AuditEventTier;
  category: AuditEventCategory;
  visibility: AuditEventVisibility;
  /** 是否属于专家侧操作（对非业务管理员隐藏真实专家姓名） */
  anonymizeExpert?: boolean;
  /** 默认动作标签 */
  label: string;
  /** 可选自定义一句话摘要生成器 */
  format?: (
    entry: AuditLogItemRecord,
    lookup: AuditEntityLookup,
    viewer: AuditViewerMode,
  ) => { headline: string; summary?: string | null };
}

export function snapStr(obj: Record<string, unknown> | undefined, key: string): string | null {
  const v = obj?.[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

export function projectNameOf(entry: AuditLogItemRecord, lookup: AuditEntityLookup): string | null {
  if (entry.projectId) {
    const p = lookup.projects.get(entry.projectId);
    if (p) return p.name;
  }
  const fromSnap =
    snapStr(entry.diffSnapshot, 'projectName') ?? snapStr(entry.diffSnapshot, 'name');
  return entry.targetType === 'PROJECT' ? fromSnap : null;
}

function projectSetNameOf(entry: AuditLogItemRecord, lookup: AuditEntityLookup): string | null {
  if (entry.projectSetId) {
    const ps = lookup.projectSets.get(entry.projectSetId);
    if (ps) return ps.name;
  }
  return entry.targetType === 'PROJECT_SET' ? snapStr(entry.diffSnapshot, 'name') : null;
}

function reviewTitleOf(entry: AuditLogItemRecord, lookup: AuditEntityLookup): string | null {
  if (entry.targetType === 'REVIEW') {
    const r = lookup.reviews.get(entry.targetId);
    if (r) return r.code ? `${r.code} ${r.title}` : r.title;
  }
  const rid = snapStr(entry.diffSnapshot, 'reviewId');
  if (rid) {
    const r = lookup.reviews.get(rid);
    if (r) return r.code ? `${r.code} ${r.title}` : r.title;
  }
  return snapStr(entry.diffSnapshot, 'reviewTitle');
}

function outcomeLabel(raw: string | null): string {
  if (raw === 'PASSED' || raw === 'CONFIRMED') return '通过';
  if (raw === 'FAILED' || raw === 'REJECTED') return '未通过';
  if (raw === 'REVOKED') return '已作废';
  return raw ?? '';
}

function simpleRule(
  tier: AuditEventTier,
  category: AuditEventCategory,
  visibility: AuditEventVisibility,
  label: string,
): AuditRuleDescriptor {
  return { tier, category, visibility, label };
}

/** 声明式审计动作翻译规则表（覆盖主要业务动作；未登记动作走兜底规则） */
export const AUDIT_TRANSLATOR_RULES: Readonly<Record<string, AuditRuleDescriptor>> = {
  // ---- 项目集与项目 ----
  PROJECT_SET_CREATED: {
    tier: 'MILESTONE',
    category: 'PROJECT',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '创建项目集',
    format: (e, l) => ({ headline: `创建项目集「${projectSetNameOf(e, l) ?? e.targetId}」` }),
  },
  PROJECT_SET_UPDATED: {
    tier: 'OPERATION',
    category: 'PROJECT',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '修改项目集',
    format: (e, l) => ({ headline: `更新项目集「${projectSetNameOf(e, l) ?? e.targetId}」` }),
  },
  PROJECT_SET_DELETED: {
    tier: 'GOVERNANCE',
    category: 'PROJECT',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '删除项目集',
  },
  PROJECT_CREATED: {
    tier: 'MILESTONE',
    category: 'PROJECT',
    visibility: 'PARTICIPANTS',
    label: '创建研发项目',
    format: (e, l) => ({ headline: `新建项目「${projectNameOf(e, l) ?? e.targetId}」` }),
  },
  PROJECT_UPDATED: {
    tier: 'OPERATION',
    category: 'PROJECT',
    visibility: 'PARTICIPANTS',
    label: '更新项目信息',
    format: (e, l) => ({ headline: `更新项目「${projectNameOf(e, l) ?? e.targetId}」信息` }),
  },
  PROJECT_MEMBERS_UPDATED: {
    tier: 'OPERATION',
    category: 'PROJECT',
    visibility: 'PARTICIPANTS',
    label: '变更项目成员',
    format: (e, l) => ({ headline: `调整项目「${projectNameOf(e, l) ?? e.targetId}」成员名单` }),
  },
  RESEARCH_TERMINATED: {
    tier: 'MILESTONE',
    category: 'PROJECT',
    visibility: 'PARTICIPANTS',
    label: '登记研发中止',
    format: (e, l) => ({
      headline: `项目「${projectNameOf(e, l) ?? e.targetId}」登记研发中止`,
      summary: e.reason ?? null,
    }),
  },
  RESEARCH_TERMINATION_REVOKED: {
    tier: 'MILESTONE',
    category: 'PROJECT',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '撤销研发中止',
  },
  INITIATION_CONFIRMED: {
    tier: 'MILESTONE',
    category: 'PROJECT',
    visibility: 'PARTICIPANTS',
    label: '确认项目立项',
    format: (e, l) => ({ headline: `项目「${projectNameOf(e, l) ?? e.targetId}」立项已确认` }),
  },
  INITIATION_RETURNED: {
    tier: 'MILESTONE',
    category: 'PROJECT',
    visibility: 'PARTICIPANTS',
    label: '立项退回',
    format: (e, l) => ({
      headline: `项目「${projectNameOf(e, l) ?? e.targetId}」立项退回`,
      summary: e.reason ?? null,
    }),
  },
  INITIATION_WITHDRAWN: {
    tier: 'MILESTONE',
    category: 'PROJECT',
    visibility: 'PARTICIPANTS',
    label: '立项撤回',
    format: (e, l) => ({
      headline: `项目「${projectNameOf(e, l) ?? e.targetId}」立项撤回`,
      summary: e.reason ?? null,
    }),
  },

  // ---- 任务、办理步骤与材料 ----
  PROJECT_SET_TASK_ADDED: {
    tier: 'OPERATION',
    category: 'TASK',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '增加任务',
    format: (e) => ({ headline: `新增任务「${snapStr(e.diffSnapshot, 'name') ?? e.targetId}」` }),
  },
  PROJECT_SET_TASK_UPDATED: simpleRule('OPERATION', 'TASK', 'BIZ_ADMIN_ONLY', '修改任务'),
  PROJECT_SET_TASK_DISCARDED: simpleRule('MILESTONE', 'TASK', 'BIZ_ADMIN_ONLY', '废弃任务'),
  META_TASK_ADDED: simpleRule('OPERATION', 'TASK', 'BIZ_ADMIN_ONLY', '增加办理步骤'),
  META_TASK_UPDATED: simpleRule('OPERATION', 'TASK', 'BIZ_ADMIN_ONLY', '修改办理步骤'),
  META_TASK_DELETED: simpleRule('OPERATION', 'TASK', 'BIZ_ADMIN_ONLY', '删除办理步骤'),
  META_TASK_COMPLETED: {
    tier: 'OPERATION',
    category: 'TASK',
    visibility: 'PARTICIPANTS',
    label: '完成办理步骤',
    format: (e, l) => {
      const pName = projectNameOf(e, l);
      const step = snapStr(e.diffSnapshot, 'metaTaskName') ?? snapStr(e.diffSnapshot, 'name');
      return {
        headline: `${pName ? `项目「${pName}」` : ''}完成办理步骤${step ? `「${step}」` : ''}`,
      };
    },
  },
  META_TASK_UNDONE: {
    tier: 'OPERATION',
    category: 'TASK',
    visibility: 'PARTICIPANTS',
    label: '撤回办理步骤完成',
  },
  TASK_ITEM_COMPLETED: {
    tier: 'MILESTONE',
    category: 'TASK',
    visibility: 'PARTICIPANTS',
    label: '标记项目任务完成',
    format: (e, l) => ({ headline: `项目「${projectNameOf(e, l) ?? e.targetId}」完成任务项` }),
  },
  TASK_ITEM_UNDONE: simpleRule('OPERATION', 'TASK', 'PARTICIPANTS', '撤回项目任务完成'),
  TASK_ITEM_REMOVED: simpleRule('OPERATION', 'TASK', 'PARTICIPANTS', '将项目移出任务'),
  TASK_ITEM_RESTORED: simpleRule('OPERATION', 'TASK', 'PARTICIPANTS', '将项目放回任务'),
  MATERIAL_LIST_PUBLISHED: simpleRule('MILESTONE', 'MATERIAL', 'PARTICIPANTS', '发布材料清单'),
  MATERIAL_PROVIDED: {
    tier: 'OPERATION',
    category: 'MATERIAL',
    visibility: 'PARTICIPANTS',
    label: '提交项目资料',
    format: (e, l) => {
      const pName = projectNameOf(e, l);
      const title = snapStr(e.diffSnapshot, 'title') ?? snapStr(e.diffSnapshot, 'fileName');
      return {
        headline: `${pName ? `项目「${pName}」` : ''}提交资料${title ? `「${title}」` : ''}`,
      };
    },
  },
  MATERIAL_REMOVED: {
    tier: 'OPERATION',
    category: 'MATERIAL',
    visibility: 'PARTICIPANTS',
    label: '清理项目资料',
  },

  // ---- 评审与打分（严格区分确认前隔离与专家匿名） ----
  REVIEW_CREATED: {
    tier: 'MILESTONE',
    category: 'REVIEW',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '创建评审',
    format: (e, l) => ({ headline: `创建评审「${reviewTitleOf(e, l) ?? e.targetId}」` }),
  },
  REVIEW_UPDATED: {
    tier: 'OPERATION',
    category: 'REVIEW',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '修改评审配置',
  },
  REVIEW_CLOSED: {
    tier: 'MILESTONE',
    category: 'REVIEW',
    visibility: 'PARTICIPANTS',
    label: '关闭评审',
    format: (e, l) => ({ headline: `评审「${reviewTitleOf(e, l) ?? e.targetId}」已关闭` }),
  },
  EXECUTION_STARTED: {
    tier: 'MILESTONE',
    category: 'REVIEW',
    visibility: 'PARTICIPANTS',
    label: '正式开评',
    format: (e, l) => ({ headline: `项目「${projectNameOf(e, l) ?? e.targetId}」进入评审打分` }),
  },
  EXECUTION_COMPLETED: {
    tier: 'MILESTONE',
    category: 'REVIEW',
    visibility: 'AFTER_CONFIRMATION',
    label: '汇总出分',
    format: (e, l, viewer) => {
      const pName = projectNameOf(e, l);
      const outcome =
        viewer === 'SYS_ADMIN' ? '' : outcomeLabel(snapStr(e.diffSnapshot, 'outcome'));
      return {
        headline: `项目「${pName ?? e.targetId}」完成评审出分${outcome ? `（${outcome}）` : ''}`,
      };
    },
  },
  EXECUTION_REVOKED: {
    tier: 'MILESTONE',
    category: 'REVIEW',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '作废评审轮次',
  },
  SUBMISSION_SUBMITTED: {
    tier: 'OPERATION',
    category: 'REVIEW',
    visibility: 'BIZ_ADMIN_ONLY',
    anonymizeExpert: true,
    label: '专家提交独立评分',
  },
  SUBMISSION_RESUBMITTED: {
    tier: 'OPERATION',
    category: 'REVIEW',
    visibility: 'BIZ_ADMIN_ONLY',
    anonymizeExpert: true,
    label: '专家重新提交评分',
  },
  SUBMISSION_RETURNED: {
    tier: 'OPERATION',
    category: 'REVIEW',
    visibility: 'BIZ_ADMIN_ONLY',
    anonymizeExpert: true,
    label: '退回专家评分修改',
  },
  EXPERT_REPLACED: {
    tier: 'OPERATION',
    category: 'REVIEW',
    visibility: 'BIZ_ADMIN_ONLY',
    anonymizeExpert: true,
    label: '更换评审专家',
  },
  OBJECTIVE_DATA_SAVED: {
    tier: 'OPERATION',
    category: 'REVIEW',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '录入客观数据',
  },
  REVIEW_CONFIRMED: {
    tier: 'MILESTONE',
    category: 'REVIEW',
    visibility: 'PARTICIPANTS',
    label: '确认评审结果',
    format: (e, l, viewer) => {
      const pName = projectNameOf(e, l);
      const outcome =
        viewer === 'SYS_ADMIN'
          ? ''
          : outcomeLabel(
              snapStr(e.fact?.sensitive, 'result') ??
                snapStr(e.fact?.sensitive, 'outcome') ??
                snapStr(e.diffSnapshot, 'result') ??
                snapStr(e.diffSnapshot, 'outcome'),
            );
      return {
        headline: `项目「${pName ?? e.targetId}」评审结果已确认${outcome ? `（${outcome}）` : ''}`,
        summary: e.reason ?? null,
      };
    },
  },
  REVIEW_CONFIRMATION_CORRECTED: {
    tier: 'MILESTONE',
    category: 'REVIEW',
    visibility: 'PARTICIPANTS',
    label: '更正评审确认',
    format: (e, l) => ({
      headline: `更正项目「${projectNameOf(e, l) ?? e.targetId}」评审确认结论`,
      summary: e.reason ?? null,
    }),
  },
  REVIEW_RUBRIC_CONFIRMED: {
    tier: 'MILESTONE',
    category: 'GOVERNANCE',
    visibility: 'BIZ_ADMIN_ONLY',
    label: '确认评审评分模型',
  },

  // ---- 检查与交付 ----
  CHECK_ROUND_OPENED: simpleRule('MILESTONE', 'CHECK', 'PARTICIPANTS', '开启检查轮次'),
  CHECK_RECORD_SAVED: simpleRule('OPERATION', 'CHECK', 'PARTICIPANTS', '录入检查结果'),
  CHECK_CONFIRMED: simpleRule('MILESTONE', 'CHECK', 'PARTICIPANTS', '确认检查结果'),
  OUTCOME_COLLECTION_CONFIRMED: {
    tier: 'MILESTONE',
    category: 'DELIVERY',
    visibility: 'PARTICIPANTS',
    label: '确认成果归集（交付）',
    format: (e, l) => ({
      headline: `项目「${projectNameOf(e, l) ?? e.targetId}」成果归集已确认并完成交付`,
    }),
  },
  CAPABILITY_REGISTERED: simpleRule('MILESTONE', 'DELIVERY', 'PARTICIPANTS', '登记能力入库'),
  ACHIEVEMENT_CREATED: simpleRule('MILESTONE', 'DELIVERY', 'PARTICIPANTS', '登记项目成果'),

  // ---- 评审会日程、分派与筹备 ----
  REVIEW_SESSION_CREATED: simpleRule('MILESTONE', 'REVIEW', 'PARTICIPANTS', '登记评审会场次'),
  REVIEW_SESSION_UPDATED: simpleRule('OPERATION', 'REVIEW', 'PARTICIPANTS', '调整评审会安排'),
  REVIEW_SESSION_SCHEDULED: simpleRule('OPERATION', 'REVIEW', 'PARTICIPANTS', '排入评审会日程'),
  REVIEW_SESSION_ITEM_REPLANNED: simpleRule(
    'OPERATION',
    'REVIEW',
    'PARTICIPANTS',
    '调整项目评审日程',
  ),
  REVIEW_SESSION_ITEM_CANCELLED: simpleRule(
    'OPERATION',
    'REVIEW',
    'PARTICIPANTS',
    '取消项目评审日程',
  ),
  REVIEW_SESSION_NOTICE_SENT: simpleRule('MILESTONE', 'REVIEW', 'PARTICIPANTS', '发出评审会通知'),
  REVIEW_SESSION_NOTICE_RESENT: simpleRule('OPERATION', 'REVIEW', 'PARTICIPANTS', '重发评审会通知'),
  REVIEW_PROJECTS_SET: simpleRule('OPERATION', 'REVIEW', 'BIZ_ADMIN_ONLY', '调整评审包含的项目'),
  PROJECTS_MOVED_TO_SET: simpleRule(
    'OPERATION',
    'PROJECT',
    'BIZ_ADMIN_ONLY',
    '批量移动项目到项目集',
  ),
  EXECUTION_CREATED: simpleRule('OPERATION', 'REVIEW', 'BIZ_ADMIN_ONLY', '新建筹备中评审轮次'),
  EXECUTION_UPDATED: simpleRule('OPERATION', 'REVIEW', 'BIZ_ADMIN_ONLY', '更新筹备中评审配置'),
  TASK_DISPATCHED: simpleRule('OPERATION', 'REVIEW', 'BIZ_ADMIN_ONLY', '确认评审专家分派'),
  TASK_UPDATED: simpleRule('OPERATION', 'REVIEW', 'BIZ_ADMIN_ONLY', '修改评审专家分派'),
  TASK_CANCELLED: simpleRule('OPERATION', 'REVIEW', 'BIZ_ADMIN_ONLY', '取消评审专家分派'),
  TASK_PROJECTS_SET: simpleRule('OPERATION', 'REVIEW', 'BIZ_ADMIN_ONLY', '调整专家评审范围'),

  // ---- 治理、模板与人员配置 ----
  TASK_TEMPLATE_CREATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '新增任务模板'),
  TASK_TEMPLATE_UPDATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '修改任务模板'),
  META_TASK_TEMPLATE_CREATED: simpleRule(
    'GOVERNANCE',
    'GOVERNANCE',
    'BIZ_ADMIN_ONLY',
    '新增办理步骤模板',
  ),
  META_TASK_TEMPLATE_UPDATED: simpleRule(
    'GOVERNANCE',
    'GOVERNANCE',
    'BIZ_ADMIN_ONLY',
    '修改办理步骤模板',
  ),
  COMMON_FLOW_UPDATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '修改评审通用流程'),
  REVIEW_MODEL_CREATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '新增评审模型'),
  REVIEW_MODEL_UPDATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '修改评审模型'),
  RUBRIC_CREATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '创建评分模型草稿'),
  RUBRIC_UPDATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '保存评分模型草稿'),
  RUBRIC_PUBLISHED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '发布评分模型正式版'),
  RUBRIC_EXCEL_COMPILED: simpleRule(
    'GOVERNANCE',
    'GOVERNANCE',
    'BIZ_ADMIN_ONLY',
    'Excel AI 编译评分模型',
  ),
  REVIEW_RUBRIC_UPDATED: simpleRule(
    'GOVERNANCE',
    'GOVERNANCE',
    'BIZ_ADMIN_ONLY',
    '修改评审的评分模型',
  ),
  REVIEW_RUBRIC_IMPORTED: simpleRule(
    'GOVERNANCE',
    'GOVERNANCE',
    'BIZ_ADMIN_ONLY',
    '评审导入评分模型',
  ),
  USER_CREATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '新增人员'),
  USER_UPDATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '更新人员信息与角色'),
  USER_DISABLED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '停用账号'),
  USER_ENABLED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '启用账号'),
  USER_PWD_RESET: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '重置口令'),
  BIZ_ADMIN_GRANTED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '授权业务管理员'),
  BIZ_ADMIN_REVOKED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '取消业务管理员'),
  ADMIN_ACCOUNT_CREATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '新增管理账号'),
  ADMIN_ACCOUNT_UPDATED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '修改管理账号'),
  CONFIG_CHANGED: simpleRule('GOVERNANCE', 'GOVERNANCE', 'BIZ_ADMIN_ONLY', '更新系统参数'),
};
