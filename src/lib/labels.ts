export const PLATFORM_ROLE_LABELS: Record<string, string> = {
  SYS_ADMIN: '系统管理员',
  BIZ_ADMIN: '业务管理员（PMO）',
  USER: '普通员工',
};

export const PROJECT_STATUS_META: Record<string, { label: string; tone: string }> = {
  IN_PROGRESS: { label: '进行中', tone: 'text-blue-700 bg-blue-50 border-blue-200' },
  COMPLETED: { label: '已完成', tone: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
  SUSPENDED: { label: '已中止', tone: 'text-red-700 bg-red-50 border-red-200' },
};

export const NODE_STATUS_META: Record<string, { label: string; tone: string }> = {
  NOT_STARTED: { label: '未开始', tone: 'text-slate-500 bg-slate-100 border-slate-200' },
  IN_PROGRESS: { label: '进行中', tone: 'text-blue-700 bg-blue-50 border-blue-200' },
  IN_REVIEW: { label: '评审中', tone: 'text-amber-700 bg-amber-50 border-amber-200' },
  COMPLETED: { label: '已完成', tone: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
};

export const TASK_STATUS_META: Record<string, { label: string; tone: string }> = {
  NOT_STARTED: { label: '未开始', tone: 'text-slate-500' },
  WAITING: { label: '待发起', tone: 'text-blue-700' },
  IN_REVIEW: { label: '评审中', tone: 'text-amber-700' },
  FAILED: { label: '不合格', tone: 'text-red-700' },
  PASSED: { label: '合格', tone: 'text-emerald-700' },
  TERMINATED: { label: '已终止', tone: 'text-red-800 font-semibold' },
};

export const ROUND_STATUS_META: Record<string, { label: string; tone: string }> = {
  SCORING: { label: '打分中', tone: 'text-amber-700' },
  COMPLETED: { label: '已出分', tone: 'text-emerald-700' },
  VOIDED: { label: '已撤回（作废）', tone: 'text-slate-500 line-through' },
};

export const SKILL_STATUS_META: Record<string, { label: string; tone: string }> = {
  DRAFT: { label: '草稿', tone: 'text-amber-700' },
  PUBLISHED: { label: '已发布', tone: 'text-emerald-700' },
  ARCHIVED: { label: '已停用', tone: 'text-slate-500' },
};

export const VISIBILITY_LABELS: Record<string, string> = {
  PUBLIC_INTERNAL: '全员可见',
  DEPT_ONLY: '仅本部门可见',
  RESTRICTED: '仅项目成员可见',
};

export const SUBMISSION_PROGRESS_LABELS: Record<string, { label: string; tone: string }> = {
  NOT_STARTED: { label: '未开始', tone: 'text-slate-500' },
  DRAFT: { label: '填写中（草稿）', tone: 'text-amber-700' },
  SUBMITTED: { label: '已提交', tone: 'text-emerald-700 font-medium' },
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  STAGE_DEFINITIONS_CHANGED: '修改项目流程',
  PROJECT_CREATED: '创建项目',
  PROJECT_MEMBERS_CHANGED: '变更项目成员',
  NODE_SUBMITTED: '节点提交评审',
  NODE_COMPLETED: '节点完成推进',
  PROJECT_SUSPENDED: '项目中止推进',
  PROJECT_RESUMED: '项目恢复推进',
  SKILL_PUBLISHED: '发布评审模板',
  EXPERT_POOL_CHANGED: '维护专家库',
  ROUND_STARTED: '发起第 N 次评审',
  SUBMISSION_RETURNED: '退回专家评分',
  EXPERT_REPLACED: '更换评审专家',
  ROUND_COMPLETED: '评审出分',
  ROUND_VOIDED: '撤回评审结果',
  REVIEW_RESUBMITTED: '不合格重新提交',
  USER_CREATED: '创建人员账号',
  USER_UPDATED: '更新人员信息',
  USER_DISABLED: '禁用账号',
  USER_PWD_RESET: '重置密码',
  CONFIG_CHANGED: '更新系统参数',
  DICT_CHANGED: '维护业务字典',
  MODEL_CONFIG_CHANGED: '更新模型端点',
  AGENT_ROUTE_CHANGED: '变更模型路由',
  ARTIFACT_GC: '孤儿附件清理',
};
