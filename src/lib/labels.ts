import {
  CAPABILITY_LABELS as DOMAIN_CAPABILITY_LABELS,
  ROLE_DEFINITIONS,
  rolesOf,
  type RoleFacts,
  type RoleId,
} from '../../packages/domain/src/common/permissions.ts';

/** 角色简称与能力名称都取自权限定义（packages/domain/src/common/permissions.ts），不在前端另写一份。 */
export const ROLE_LABELS = Object.fromEntries(
  ROLE_DEFINITIONS.map((d) => [d.role, d.shortLabel]),
) as Record<RoleId, string>;

/** 一个人的角色简称，以顿号连接；只有基本角色时显示「人员」，管理账号显示「系统管理员」。 */
export function roleLabelOf(who: RoleFacts): string {
  const roles = rolesOf(who);
  const shown = roles.length > 1 ? roles.filter((r) => r !== 'MEMBER') : roles;
  return shown.map((r) => ROLE_LABELS[r]).join('、');
}

export const ACTIVITY_STATUS_META: Record<string, { label: string; tone: string }> = {
  PENDING: { label: '待评', tone: 'text-slate-500' },
  IN_PROGRESS: { label: '评审中', tone: 'text-blue-700' },
  PASSED: { label: '通过', tone: 'text-emerald-700' },
  FAILED_RETRYABLE: { label: '本轮未通过', tone: 'text-amber-700' },
  FAILED_FINAL: { label: '次数用尽', tone: 'text-red-700' },
  CLOSED: { label: '已关闭', tone: 'text-slate-500' },
};

/** 跨项目评审的状态。 */
export const REVIEW_STATUS_META: Record<string, { label: string; tone: string }> = {
  PLANNING: { label: '筹备中', tone: 'text-slate-700' },
  IN_PROGRESS: { label: '评审进行中', tone: 'text-blue-700' },
  CLOSED: { label: '已关闭', tone: 'text-slate-500' },
};

/** 任务状态。完成由任务内项目的评审结果推出；取消只用于未锁定的任务。 */
export const TASK_STATUS_META: Record<string, { label: string; tone: string }> = {
  OPEN: { label: '进行中', tone: 'text-blue-700' },
  DONE: { label: '已完成', tone: 'text-emerald-700' },
  CANCELLED: { label: '已取消', tone: 'text-slate-500' },
};

export const EXECUTION_LIFECYCLE_META: Record<string, { label: string; tone: string }> = {
  PREPARING: { label: '筹备配置中', tone: 'text-slate-700' },
  SCORING: { label: '独立打分中', tone: 'text-amber-700' },
  COMPLETED: { label: '已出分裁决', tone: 'text-emerald-700' },
};

export const EXECUTION_OUTCOME_META: Record<string, { label: string; tone: string }> = {
  PASSED: { label: '通过', tone: 'text-emerald-700' },
  FAILED: { label: '未通过', tone: 'text-amber-700' },
  REVOKED: { label: '已作废', tone: 'text-slate-500 line-through' },
};

export const RUBRIC_SOURCE_LABELS: Record<string, string> = {
  EXCEL_AI_COMPILED: 'Excel AI 编译',
  MANUAL: '手工编排',
  CLONE: '复制自其他基线',
};

/** 评估项种类 */
export const ITEM_TYPE_LABELS: Record<string, string> = {
  SCORE: '计分项',
  PASS_FAIL: '通过项',
  TEXT: '意见项',
};

/** 评估项来源 */
export const ITEM_SOURCE_LABELS: Record<string, string> = {
  SUBJECTIVE: '主观（专家填）',
  OBJECTIVE: '客观（录入）',
};

/** 计分方式 */
export const SCORING_METHOD_LABELS: Record<string, string> = {
  EXPERT_SCORE: '主观计分',
  EXPERT_PASS: '主观通过',
  EXPERT_COMMENT: '主观意见',
  OBJECTIVE: '客观',
};

/** 主观通过项的多人判定规则 */
export const PASS_VOTE_RULE_LABELS: Record<string, string> = {
  UNANIMOUS: '全票通过',
  MAJORITY: '多数通过',
};

export const VISIBILITY_LABELS: Record<string, string> = {
  PUBLIC_INTERNAL: '全员可见',
  DEPT_ONLY: '仅本部门可见',
  RESTRICTED: '仅项目成员可见',
};

export const SUBMISSION_PROGRESS_LABELS: Record<string, { label: string; tone: string }> = {
  NOT_SUBMITTED: { label: '未提交', tone: 'text-slate-500' },
  SUBMITTED: { label: '已提交', tone: 'text-emerald-700 font-medium' },
};

export const CAPABILITY_LABELS: Record<string, string> = DOMAIN_CAPABILITY_LABELS;

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  STAGES_UPDATED: '更新有序阶段目录',
  RUBRIC_CREATED: '创建评分模型草稿',
  RUBRIC_EXCEL_COMPILED: 'Excel AI 编译生成评分模型',
  RUBRIC_UPDATED: '保存评分模型草稿',
  RUBRIC_PUBLISHED: '发布评分模型正式版',
  RUBRIC_ARCHIVED: '归档停用评分模型',
  RUBRIC_COMPLETED: '评分模型版本完成（评审开评）',
  RUBRIC_DELETED: '删除评分模型版本',
  REVIEW_RUBRIC_UPDATED: '修改评审的评分模型',
  REVIEW_RUBRIC_IMPORTED: '评审从 Excel 导入评分模型',
  REVIEW_RUBRIC_CONFIRMED: '确认评审的评分模型',
  REVIEW_RUBRIC_LOCK_TAKEN: '取得评审评分模型的修改锁',
  ACTIVITY_RETRY_POLICY_MIGRATED: '升级时按评分模型同步评审项再评规则',
  PROJECT_CREATED: '创建研发项目',
  PROJECT_UPDATED: '更新项目信息 / 所处阶段',
  PROJECT_MEMBERS_UPDATED: '变更项目成员',
  ACTIVITY_CREATED: '创建阶段活动',
  REVIEW_CREATED: '创建跨项目评审',
  REVIEW_UPDATED: '修改评审信息 / 改选评分模型',
  REVIEW_PROJECTS_SET: '调整评审包含的项目',
  REVIEW_CLOSED: '关闭评审',
  REVIEW_DISCARDED: '废弃（删除）未开评的评审',
  // 旧版本整表保存评审种类时的记录，仍要能显示
  REVIEW_KINDS_UPDATED: '更新评审种类',
  TASK_TEMPLATE_CREATED: '新增任务模板',
  TASK_TEMPLATE_UPDATED: '修改任务模板',
  META_TASK_TEMPLATE_CREATED: '新增办理步骤模板',
  META_TASK_TEMPLATE_UPDATED: '修改办理步骤模板',
  COMMON_FLOW_UPDATED: '修改评审通用流程',
  MATERIAL_KIND_CREATED: '新增名录里的材料',
  MATERIAL_KIND_UPDATED: '修改名录里的材料',
  MATERIAL_SET_CREATED: '新增材料集',
  MATERIAL_SET_UPDATED: '修改材料集',
  PROJECT_SET_TASK_ADDED: '增加任务',
  PROJECT_SET_TASK_UPDATED: '修改任务',
  PROJECT_SET_TASK_DISCARDED: '废弃任务',
  META_TASK_ADDED: '增加办理步骤',
  META_TASK_UPDATED: '修改任务里的办理步骤',
  META_TASK_DELETED: '删除办理步骤',
  META_TASK_COMPLETED: '完成办理步骤',
  META_TASK_UNDONE: '撤回办理步骤的完成',
  TASK_ITEM_COMPLETED: '标记项目完成',
  TASK_ITEM_UNDONE: '撤回项目的完成',
  TASK_ITEM_REMOVED: '把项目移出任务',
  TASK_ITEM_RESTORED: '把项目放回任务',
  MATERIAL_PROVIDED: '提供资料',
  MATERIAL_REMOVED: '清理资料',
  REVIEW_MODEL_CREATED: '新增评审模型',
  REVIEW_MODEL_UPDATED: '修改评审模型',
  PROJECT_SET_CREATED: '创建项目集',
  PROJECT_SET_UPDATED: '修改项目集',
  PROJECT_SET_DELETED: '删除项目集',
  PROJECTS_MOVED_TO_SET: '批量移动项目到项目集',
  // 项目批次升格为项目集之前的审计记录
  BATCH_CREATED: '创建项目批次',
  BATCH_UPDATED: '修改项目批次',
  BATCH_DELETED: '删除项目批次',
  PROJECTS_BATCH_SET: '批量设置项目批次',
  TASK_DISPATCHED: '确认评审任务分派',
  TASK_UPDATED: '修改评审任务',
  TASK_CANCELLED: '取消评审任务',
  TASK_PROJECTS_SET: '调整评审任务包含的项目',
  ACTIVITY_UPDATED: '更新活动配置 / 材料说明',
  EXECUTION_CREATED: '新建筹备中评审执行',
  EXECUTION_UPDATED: '更新筹备中评审配置',
  EXECUTION_STARTED: '正式启动评审打分',
  OBJECTIVE_DATA_SAVED: '录入客观数据',
  SUBMISSION_SUBMITTED: '专家提交独立评分',
  SUBMISSION_RESUBMITTED: '专家退回后重新提交评分',
  SUBMISSION_RETURNED: '退回专家评分修改',
  EXPERT_REPLACED: '更换评审专家',
  EXECUTION_COMPLETED: '执行确定性汇总出分',
  EXECUTION_REVOKED: '作废评审执行节点',
  REVIEW_CONFIRMED: '确认一次评审的结果',
  REVIEW_CONFIRMATION_CORRECTED: '更正评审确认',
  RESEARCH_TERMINATED: '登记研发中止',
  RESEARCH_TERMINATION_REVOKED: '撤销研发中止',
  EXPERT_POOL_CHANGED: '维护专家资格库',
  USER_CREATED: '新增人员',
  USER_UPDATED: '更新人员信息与角色',
  USER_DISABLED: '停用账号',
  USER_ENABLED: '启用账号',
  USER_PWD_RESET: '重置口令',
  BIZ_ADMIN_GRANTED: '授权业务管理员',
  BIZ_ADMIN_REVOKED: '取消业务管理员',
  ADMIN_ACCOUNT_CREATED: '新增管理账号',
  ADMIN_ACCOUNT_UPDATED: '修改管理账号',
  CONFIG_CHANGED: '更新系统参数',
  DICT_CHANGED: '维护业务字典',
  MODEL_CONFIG_CHANGED: '更新模型端点配置',
  AGENT_ROUTE_CHANGED: '变更模型路由',
  BACKUP_RUN: '执行数据库冷备份',
  ARTIFACT_GC: '孤儿附件清理',
  AI_TRACE_PURGE: '清理过期的 AI 执行记录',
};

/** 客观项录入的两个个数，如「应完成 6 个，已完成 4 个」 */
export function formatObjectiveCounts(
  counts: { target?: number | null; actual?: number | null } | undefined | null,
  unit?: string,
): string {
  if (!counts) return '';
  const u = unit ?? '';
  const part = (label: string, v: number | null | undefined) =>
    v === null || v === undefined ? `${label} —` : `${label} ${v}${u}`;
  return `${part('应完成', counts.target)}，${part('已完成', counts.actual)}`;
}

/** 评审确认的依据 */
export const CONFIRMATION_BASIS_LABELS: Record<string, string> = {
  SIGNED_MATERIAL: '签字材料',
  SCORE_RESULT: '评分结果',
  MIGRATED: '迁移补登',
};
