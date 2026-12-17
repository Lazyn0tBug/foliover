/**
 * 平台角色与能力（权限）的唯一定义处。
 *
 * 以前同一条规则写在三处：API 路由按角色名放行（requirePlatformRole）、用例里各自比较
 * `platformRole === 'BIZ_ADMIN'`、角色目录页（listRoles）另写一份只用于展示的能力清单，
 * 三者靠人工保持一致。现在：
 * - 路由用 requireCapability(能力) 放行，用例用 can / assertCan 判断，前端也引用这里；
 * - 角色目录页直接展示 ROLE_DEFINITIONS，看到的就是实际生效的能力；
 * - 除本文件（和前端 src/app/permissions.ts）外，不再出现角色名字面量的比较（一致性检查会拦）。
 *
 * 能力分两类：
 * - 闸门能力（GateCapability）：有就能做，没有就 403，由 can / assertCan / requireCapability 判断；
 * - 范围能力（ScopedCapability）：只作说明，是否可做还要看具体数据（是不是成员、是不是获派专家等），
 *   由领域规则判断，不能拿来当闸门（类型上就不允许）。
 */
import { DomainError } from './errors.ts';
import type { PlatformRole, UserRecord } from './types.ts';

export const PLATFORM_ROLES = [
  'SYS_ADMIN',
  'BIZ_ADMIN',
  'USER',
] as const satisfies readonly PlatformRole[];

export type GateCapability =
  // 系统管理员
  | 'USER_MANAGE'
  | 'USER_IMPORT'
  | 'DICT_MANAGE'
  | 'MODEL_MANAGE'
  | 'SYSTEM_CONFIG'
  | 'SYSTEM_MONITOR'
  | 'BACKUP_TRIGGER'
  // 系统管理员与业务管理员
  | 'USER_VIEW'
  | 'ROLE_VIEW'
  | 'EXPERT_POOL_MANAGE'
  | 'AUDIT_VIEW'
  | 'PROJECT_VIEW_ALL'
  // 业务管理员
  | 'STAGE_MANAGE'
  | 'RUBRIC_MANAGE'
  | 'RUBRIC_COMPILE_EXCEL'
  | 'PROJECT_MANAGE'
  | 'TASK_MANAGE'
  | 'ACTIVITY_MANAGE'
  | 'EXECUTION_ORCHESTRATE'
  | 'REVIEW_MANAGE'
  | 'DASHBOARD_VIEW'
  | 'DASHBOARD_ANALYZE';

export type ScopedCapability =
  | 'PROJECT_VIEW_VISIBLE'
  | 'ACTIVITY_VIEW_VISIBLE'
  | 'EXPERT_SCORE_WHEN_ASSIGNED'
  | 'EXECUTION_RESULT_VIEW';

export type Capability = GateCapability | ScopedCapability;

export interface RoleDefinition {
  role: PlatformRole;
  /** 角色目录页的完整名称 */
  label: string;
  /** 页眉、用户列表等处的简短名称 */
  shortLabel: string;
  description: string;
  /** 盲评分数隔离：看不到任何评审分值、专家意见，审计日志里的评分字段也会被遮盖 */
  scoreBlind: boolean;
  capabilities: readonly Capability[];
}

export const ROLE_DEFINITIONS: readonly RoleDefinition[] = [
  {
    role: 'SYS_ADMIN',
    label: '系统管理员',
    shortLabel: '系统管理员',
    description:
      '负责用户账号、角色与组织字典、AI 模型端点与路由、全局参数及安全审计（严格执行评审分数盲视隔离）。',
    scoreBlind: true,
    capabilities: [
      'USER_MANAGE',
      'USER_IMPORT',
      'USER_VIEW',
      'ROLE_VIEW',
      'DICT_MANAGE',
      'MODEL_MANAGE',
      'SYSTEM_CONFIG',
      'SYSTEM_MONITOR',
      'BACKUP_TRIGGER',
      'EXPERT_POOL_MANAGE',
      'AUDIT_VIEW',
      'PROJECT_VIEW_ALL',
    ],
  },
  {
    role: 'BIZ_ADMIN',
    label: '业务管理员（PMO）',
    shortLabel: '业务管理员（PMO）',
    description:
      '负责有序阶段维护、评分模型工坊与 Excel AI 编译、项目立项、专家库维护及分支链表评审统筹。',
    scoreBlind: false,
    capabilities: [
      'STAGE_MANAGE',
      'RUBRIC_MANAGE',
      'RUBRIC_COMPILE_EXCEL',
      'PROJECT_MANAGE',
      'PROJECT_VIEW_ALL',
      'TASK_MANAGE',
      'ACTIVITY_MANAGE',
      'REVIEW_MANAGE',
      'EXECUTION_ORCHESTRATE',
      'EXPERT_POOL_MANAGE',
      'DASHBOARD_VIEW',
      'DASHBOARD_ANALYZE',
      'USER_VIEW',
      'ROLE_VIEW',
      'AUDIT_VIEW',
    ],
  },
  {
    role: 'USER',
    label: '普通用户 / 评审专家',
    shortLabel: '普通员工',
    description:
      '项目团队成员按可见范围查看项目进展与已出分结果；具备专家资格时受邀对获派评审活动独立盲评打分。',
    scoreBlind: false,
    capabilities: [
      'PROJECT_VIEW_VISIBLE',
      'ACTIVITY_VIEW_VISIBLE',
      'EXPERT_SCORE_WHEN_ASSIGNED',
      'EXECUTION_RESULT_VIEW',
    ],
  },
];

export const CAPABILITY_LABELS: Record<Capability, string> = {
  USER_MANAGE: '人员账号管理',
  USER_IMPORT: '批量花名册导入',
  USER_VIEW: '人员账号查看',
  ROLE_VIEW: '角色权限目录查看',
  DICT_MANAGE: '部门/行业字典维护',
  MODEL_MANAGE: '模型配置（主模型与备用顺序）',
  SYSTEM_CONFIG: '系统运行参数配置',
  SYSTEM_MONITOR: '存储与备份运行状态查看',
  BACKUP_TRIGGER: '手工冷备份触发',
  EXPERT_POOL_MANAGE: '专家资格库维护',
  AUDIT_VIEW: '全链路审计查看',
  PROJECT_VIEW_ALL: '查看全部项目',
  STAGE_MANAGE: '有序阶段目录维护',
  RUBRIC_MANAGE: '评审内修改与确认评分模型',
  RUBRIC_COMPILE_EXCEL: '评审内从 Excel 导入评分模型',
  PROJECT_MANAGE: '研发项目立项与维护（含批次）',
  TASK_MANAGE: '任务派发与维护',
  ACTIVITY_MANAGE: '评审活动与材料说明配置',
  REVIEW_MANAGE: '评审与评审种类维护',
  EXECUTION_ORCHESTRATE: '发起/退回/换人/出分/撤回',
  DASHBOARD_VIEW: '结果看板查看',
  DASHBOARD_ANALYZE: '看板 AI 分析',
  PROJECT_VIEW_VISIBLE: '可见范围项目查看',
  ACTIVITY_VIEW_VISIBLE: '阶段评审活动查看',
  EXPERT_SCORE_WHEN_ASSIGNED: '获派评审独立打分填报',
  EXECUTION_RESULT_VIEW: '已出分评审结果查看与导出',
};

const DEFINITION_BY_ROLE = new Map(ROLE_DEFINITIONS.map((d) => [d.role, d]));

type RoleHolder = PlatformRole | Pick<UserRecord, 'platformRole'>;

function roleOf(who: RoleHolder): PlatformRole {
  return typeof who === 'string' ? who : who.platformRole;
}

function definitionOf(who: RoleHolder): RoleDefinition | undefined {
  return DEFINITION_BY_ROLE.get(roleOf(who));
}

/** 是否具备某项闸门能力。未知角色一律没有。 */
export function can(who: RoleHolder, capability: GateCapability): boolean {
  return definitionOf(who)?.capabilities.includes(capability) ?? false;
}

/** 不具备该能力时抛出 FORBIDDEN_ROLE（403），提示文字由调用处给出。 */
export function assertCan(who: RoleHolder, capability: GateCapability, message: string): void {
  if (!can(who, capability)) {
    throw new DomainError('FORBIDDEN_ROLE', message);
  }
}

/** 是否受盲评分数隔离（看不到任何评审分值与专家意见）。未知角色按隔离处理。 */
export function isScoreBlind(who: RoleHolder): boolean {
  return definitionOf(who)?.scoreBlind ?? true;
}

/** 把外部传入的角色值规范成平台角色；不认识的值按普通用户处理。 */
export function parsePlatformRole(value: unknown): PlatformRole {
  return (PLATFORM_ROLES as readonly unknown[]).includes(value) ? (value as PlatformRole) : 'USER';
}
