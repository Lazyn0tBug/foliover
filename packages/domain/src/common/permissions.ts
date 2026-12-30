/**
 * 角色与能力（权限）的唯一定义处。
 *
 * - 路由用 requireCapability(能力) 放行，用例用 can / assertCan 判断，前端也引用这里；
 * - 角色目录页直接展示 ROLE_DEFINITIONS，看到的就是实际生效的能力；
 * - 除本文件（和前端 src/app/permissions.ts）外，不再出现账号种类与角色名字面量的比较（一致性检查会拦）。
 *
 * 角色放在人员上：领导、业务管理员、专家可以兼任（领导除外），能力取各角色的并集；每位人员另有
 * 「人员」这一基本角色（查看可见范围内的项目、作为项目人员与获派专家时的操作）。系统管理员使用
 * 单独的管理账号，不在人员库中，没有业务角色。
 *
 * 能力分两类：
 * - 闸门能力（GateCapability）：有就能做，没有就 403，由 can / assertCan / requireCapability 判断；
 * - 范围能力（ScopedCapability）：只作说明，是否可做还要看具体数据（是不是成员、是不是获派专家等），
 *   由领域规则判断，不能拿来当闸门（类型上就不允许）。
 */
import { DomainError } from './errors.ts';
import type { AccountKind, PersonRole, UserRecord } from './types.ts';

/** 能力目录里的角色：管理账号、人员的三个业务角色，以及每位人员都有的基本角色。 */
export type RoleId = 'SYS_ADMIN' | PersonRole | 'MEMBER';

export const ROLE_IDS = [
  'SYS_ADMIN',
  'LEADER',
  'BIZ_ADMIN',
  'EXPERT',
  'MEMBER',
] as const satisfies readonly RoleId[];

export const PERSON_ROLES = [
  'LEADER',
  'BIZ_ADMIN',
  'EXPERT',
] as const satisfies readonly PersonRole[];

export type GateCapability =
  // 系统管理员（管理账号）
  | 'ACCOUNT_MANAGE'
  | 'BIZ_ADMIN_GRANT'
  | 'ADMIN_ACCOUNT_MANAGE'
  | 'DICT_MANAGE'
  | 'MODEL_MANAGE'
  | 'SYSTEM_CONFIG'
  | 'SYSTEM_MONITOR'
  | 'BACKUP_TRIGGER'
  // 多个角色共有
  | 'USER_VIEW'
  | 'ROLE_VIEW'
  | 'AUDIT_VIEW'
  | 'PROJECT_VIEW_ALL'
  | 'DASHBOARD_VIEW'
  // 业务管理员
  | 'PERSON_MANAGE'
  | 'PERSON_IMPORT'
  | 'EXPERT_POOL_MANAGE'
  | 'RUBRIC_MANAGE'
  | 'RUBRIC_COMPILE_EXCEL'
  | 'TEMPLATE_MANAGE'
  | 'PROJECT_MANAGE'
  | 'TASK_MANAGE'
  | 'ACTIVITY_MANAGE'
  | 'EXECUTION_ORCHESTRATE'
  | 'REVIEW_MANAGE'
  | 'DASHBOARD_ANALYZE';

export type ScopedCapability =
  | 'PROJECT_VIEW_VISIBLE'
  | 'ACTIVITY_VIEW_VISIBLE'
  | 'EXPERT_SCORE_WHEN_ASSIGNED'
  | 'EXECUTION_RESULT_VIEW';

export type Capability = GateCapability | ScopedCapability;

export interface RoleDefinition {
  role: RoleId;
  /** 角色目录页的完整名称 */
  label: string;
  /** 页眉、人员列表等处的简短名称 */
  shortLabel: string;
  description: string;
  /** 盲评分数隔离：看不到任何评审分值、专家意见，审计日志里的评分字段也会被遮盖 */
  scoreBlind: boolean;
  capabilities: readonly Capability[];
}

export const ROLE_DEFINITIONS: readonly RoleDefinition[] = [
  {
    role: 'SYS_ADMIN',
    label: '系统管理员（管理账号）',
    shortLabel: '系统管理员',
    description:
      '使用单独的管理账号，不在人员库中、没有业务角色：负责系统设置（AI 模型、系统参数、部门与行业字典、备份）、账号的启用与停用和重置口令、授权业务管理员、维护管理账号与安全审计；看不到评分模型、分数与意见。',
    scoreBlind: true,
    capabilities: [
      'ACCOUNT_MANAGE',
      'BIZ_ADMIN_GRANT',
      'ADMIN_ACCOUNT_MANAGE',
      'USER_VIEW',
      'ROLE_VIEW',
      'DICT_MANAGE',
      'MODEL_MANAGE',
      'SYSTEM_CONFIG',
      'SYSTEM_MONITOR',
      'BACKUP_TRIGGER',
      'AUDIT_VIEW',
      'PROJECT_VIEW_ALL',
    ],
  },
  {
    role: 'LEADER',
    label: '领导',
    shortLabel: '领导',
    description: '观测各项目集、各项目的进展与结果，只看不改，不兼任其他业务角色。',
    scoreBlind: false,
    capabilities: ['PROJECT_VIEW_ALL', 'DASHBOARD_VIEW', 'USER_VIEW', 'ROLE_VIEW'],
  },
  {
    role: 'BIZ_ADMIN',
    label: '业务管理员（PMO）',
    shortLabel: '业务管理员',
    description:
      '由系统管理员授权，组织研发管理：维护人员、领导与专家角色和专家库，维护模板与目录（评审模型、评审种类）与评分模型，建立项目与评审，分派专家，录入客观数据，出分、撤回与再评，查看看板与 AI 分析。',
    scoreBlind: false,
    capabilities: [
      'PERSON_MANAGE',
      'PERSON_IMPORT',
      'EXPERT_POOL_MANAGE',
      'RUBRIC_MANAGE',
      'RUBRIC_COMPILE_EXCEL',
      'TEMPLATE_MANAGE',
      'PROJECT_MANAGE',
      'PROJECT_VIEW_ALL',
      'TASK_MANAGE',
      'ACTIVITY_MANAGE',
      'REVIEW_MANAGE',
      'EXECUTION_ORCHESTRATE',
      'DASHBOARD_VIEW',
      'DASHBOARD_ANALYZE',
      'USER_VIEW',
      'ROLE_VIEW',
      'AUDIT_VIEW',
    ],
  },
  {
    role: 'EXPERT',
    label: '专家',
    shortLabel: '专家',
    description: '专家库中的人员：查看分派给自己的项目、材料与评分标准，独立打分并写意见。',
    scoreBlind: false,
    capabilities: ['EXPERT_SCORE_WHEN_ASSIGNED'],
  },
  {
    role: 'MEMBER',
    label: '人员（项目人员）',
    shortLabel: '人员',
    description:
      '每位人员都有的基本角色：按可见范围查看项目进展；作为项目人员时查看本项目已出分的结论与意见。',
    scoreBlind: false,
    capabilities: ['PROJECT_VIEW_VISIBLE', 'ACTIVITY_VIEW_VISIBLE', 'EXECUTION_RESULT_VIEW'],
  },
];

export const CAPABILITY_LABELS: Record<Capability, string> = {
  ACCOUNT_MANAGE: '账号启用、停用与重置口令',
  BIZ_ADMIN_GRANT: '授权业务管理员',
  ADMIN_ACCOUNT_MANAGE: '管理账号维护',
  USER_VIEW: '人员与账号查看',
  ROLE_VIEW: '角色权限目录查看',
  DICT_MANAGE: '部门/行业字典维护',
  MODEL_MANAGE: 'AI 模型配置（主模型与备用顺序）',
  SYSTEM_CONFIG: '系统运行参数配置',
  SYSTEM_MONITOR: '存储与备份运行状态查看',
  BACKUP_TRIGGER: '手工冷备份触发',
  AUDIT_VIEW: '全链路审计查看',
  PROJECT_VIEW_ALL: '查看全部项目',
  DASHBOARD_VIEW: '结果看板查看',
  PERSON_MANAGE: '人员维护（含领导与专家角色）',
  PERSON_IMPORT: '人员批量导入',
  EXPERT_POOL_MANAGE: '专家库维护',
  RUBRIC_MANAGE: '评审内修改与确认评分模型',
  RUBRIC_COMPILE_EXCEL: '评审内从 Excel 导入评分模型',
  TEMPLATE_MANAGE: '模板与目录维护（评审模型等）',
  PROJECT_MANAGE: '研发项目立项与维护（含项目集）',
  TASK_MANAGE: '任务派发与维护',
  ACTIVITY_MANAGE: '评审活动与材料说明配置',
  REVIEW_MANAGE: '评审与评审种类维护',
  EXECUTION_ORCHESTRATE: '发起/换人/出分/作废',
  DASHBOARD_ANALYZE: '看板 AI 分析',
  PROJECT_VIEW_VISIBLE: '可见范围项目查看',
  ACTIVITY_VIEW_VISIBLE: '阶段评审活动查看',
  EXPERT_SCORE_WHEN_ASSIGNED: '获派评审独立打分填报',
  EXECUTION_RESULT_VIEW: '已出分评审结果查看与导出',
};

const DEFINITION_BY_ROLE = new Map(ROLE_DEFINITIONS.map((d) => [d.role, d]));

/** 判断能力时需要的账号信息 */
export type RoleFacts = Pick<UserRecord, 'accountKind' | 'isLeader' | 'isBizAdmin' | 'isExpert'>;

export type RoleHolder = RoleId | RoleFacts;

/** 账号具有的全部角色：管理账号只有系统管理员；人员有基本角色，加上兼任的业务角色。 */
export function rolesOf(who: RoleHolder): RoleId[] {
  if (typeof who === 'string') return [who];
  if (who.accountKind === 'ADMIN') return ['SYS_ADMIN'];
  const roles: RoleId[] = [];
  if (who.isLeader) roles.push('LEADER');
  if (who.isBizAdmin) roles.push('BIZ_ADMIN');
  if (who.isExpert) roles.push('EXPERT');
  roles.push('MEMBER');
  return roles;
}

/** 审计记录里的操作人角色：各角色以「+」连接，例如 BIZ_ADMIN+EXPERT+MEMBER。 */
export function actorRoleOf(who: RoleFacts): string {
  return rolesOf(who).join('+');
}

/** 是否具备某项闸门能力：任一角色具备即可。未知角色一律没有。 */
export function can(who: RoleHolder, capability: GateCapability): boolean {
  return rolesOf(who).some(
    (role) => DEFINITION_BY_ROLE.get(role)?.capabilities.includes(capability) ?? false,
  );
}

/** 不具备该能力时抛出 FORBIDDEN_ROLE（403），提示文字由调用处给出。 */
export function assertCan(who: RoleHolder, capability: GateCapability, message: string): void {
  if (!can(who, capability)) {
    throw new DomainError('FORBIDDEN_ROLE', message);
  }
}

/** 是否受盲评分数隔离（看不到任何评审分值与专家意见）。未知角色按隔离处理。 */
export function isScoreBlind(who: RoleHolder): boolean {
  return rolesOf(who).some((role) => DEFINITION_BY_ROLE.get(role)?.scoreBlind ?? true);
}

/** 是否为系统管理员的管理账号 */
export function isAdminAccount(who: Pick<UserRecord, 'accountKind'>): boolean {
  return who.accountKind === 'ADMIN';
}

/** 把外部传入的账号种类规范化；不认识的值按人员处理。 */
export function parseAccountKind(value: unknown): AccountKind {
  return value === 'ADMIN' ? 'ADMIN' : 'PERSON';
}

/**
 * 角色的兼任冲突（不依赖范围的部分）：管理账号没有业务角色；领导不兼任其他业务角色。
 * 按范围的冲突（组织评审的业务管理员不担任该评审的专家、项目人员不担任本项目的专家等）由评审分派检查。
 * 返回冲突的说明；没有冲突返回 null。
 */
export function roleConflictOf(who: RoleFacts): string | null {
  if (who.accountKind === 'ADMIN') {
    return who.isLeader || who.isBizAdmin || who.isExpert
      ? '管理账号没有业务角色，不能是领导、业务管理员或专家'
      : null;
  }
  if (who.isLeader && (who.isBizAdmin || who.isExpert)) {
    return '领导不兼任业务管理员或专家';
  }
  return null;
}

/** 有兼任冲突时抛出 VALIDATION_ERROR（400）。 */
export function assertNoRoleConflict(who: RoleFacts): void {
  const conflict = roleConflictOf(who);
  if (conflict) throw new DomainError('VALIDATION_ERROR', conflict);
}

/** 领导不兼任项目人员（DOC-02 §7.2 第 9 条）。 */
export function assertLeaderNotProjectMember(
  user: Pick<UserRecord, 'displayName' | 'isLeader'>,
): void {
  if (user.isLeader) {
    throw new DomainError('VALIDATION_ERROR', `领导「${user.displayName}」不兼任项目人员`);
  }
}

/** 同一项目集中，项目人员不担任业务管理员（DOC-02 §7.2 第 10 条）。 */
export function assertNotProjectSetMemberForBizAdmin(
  isMemberInProjectSet: boolean,
  displayName: string,
): void {
  if (isMemberInProjectSet) {
    throw new DomainError(
      'FORBIDDEN_ROLE',
      `「${displayName}」是本项目集的项目人员，同一项目集中项目人员不担任业务管理员`,
    );
  }
}
