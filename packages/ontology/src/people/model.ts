/**
 * 人员与账号的不变量与动作（DOC-02 §7.2、§8.6）：领导不兼任、按范围的兼任冲突、人员与账号一对一。
 */
import type { ActionDef, LogicDef } from '../kernel.ts';
import { at, block, bool, listOf, oneOf, p, ref, str, type Facts } from '../define.ts';

const FILE = 'packages/ontology/src/people/model.ts';
const APP = 'packages/application/src';
const PERMISSIONS = 'packages/domain/src/common/permissions.ts';

export type BusinessRole = 'LEADER' | 'BIZ_ADMIN' | 'EXPERT';

export interface PeopleSnapshot {
  persons: readonly { id: string; roles: readonly BusinessRole[] }[];
  accounts: readonly { id: string; personId: string }[];
  /** 项目人员：人员在哪个项目集的哪个项目 */
  members: readonly { personId: string; projectId: string; projectSetId: string }[];
  /** 评审：组织评审的业务管理员与分派的专家 */
  reviews: readonly {
    id: string;
    projectSetId: string;
    organizerId: string;
    assignments: readonly { expertId: string; projectIds: readonly string[] }[];
  }[];
}

/**
 * 核对人员的不变量：人员与账号一对一；领导不兼任其他业务角色；兼任冲突按范围处理——
 * 同一评审中组织评审的业务管理员不担任专家，项目人员不担任本项目的专家，
 * 同一项目集中项目人员不担任业务管理员。
 */
export function checkPeopleInvariants(s: PeopleSnapshot): string[] {
  const out: string[] = [];
  const count = new Map<string, number>();
  for (const a of s.accounts) count.set(a.personId, (count.get(a.personId) ?? 0) + 1);
  for (const person of s.persons) {
    const n = count.get(person.id) ?? 0;
    if (n !== 1) out.push(`人员 ${person.id} 有 ${n} 个账号`);
  }
  const memberOf = new Map<string, { projectId: string; projectSetId: string }[]>();
  for (const m of s.members) memberOf.set(m.personId, [...(memberOf.get(m.personId) ?? []), m]);
  for (const person of s.persons) {
    if (!person.roles.includes('LEADER')) continue;
    if (person.roles.length > 1 || memberOf.has(person.id))
      out.push(`领导 ${person.id} 兼任了其他业务角色`);
  }
  for (const r of s.reviews) {
    const own = memberOf.get(r.organizerId) ?? [];
    if (own.some((m) => m.projectSetId === r.projectSetId))
      out.push(`评审 ${r.id} 的组织人是本项目集的项目人员`);
    for (const a of r.assignments) {
      if (a.expertId === r.organizerId) out.push(`评审 ${r.id} 的组织人担任了专家`);
      const mine = new Set((memberOf.get(a.expertId) ?? []).map((m) => m.projectId));
      for (const pid of a.projectIds)
        if (mine.has(pid)) out.push(`专家 ${a.expertId} 被分派了本人所在的项目 ${pid}`);
    }
  }
  return out;
}

export const peopleLogic: LogicDef[] = [
  {
    name: 'leaderExclusive',
    label: '领导不兼任其他业务角色',
    kind: 'INVARIANT',
    on: ['Person', 'ProjectMember'],
    docRef: 'DOC-02 §7.2 第 9 条',
    implStatus: 'IMPLEMENTED',
    rule: '有领导角色的人员没有其他角色，也不是项目人员。',
    implementedBy: at(PERMISSIONS, 'assertLeaderNotProjectMember'),
  },
  {
    name: 'roleConflictsByScope',
    label: '兼任冲突按范围处理',
    kind: 'INVARIANT',
    on: ['Person', 'ProjectMember', 'Review', 'ReviewAssignment'],
    docRef: 'DOC-02 §7.2 第 10 条',
    implStatus: 'IMPLEMENTED',
    rule: '同一评审中组织评审的业务管理员不担任专家；项目人员不担任本项目的专家；同一项目集中项目人员不担任业务管理员。',
    implementedBy: at(`${APP}/role-conflicts.ts`, 'assertActorNotProjectSetMember'),
  },
  {
    name: 'sysAdminSeparate',
    label: '系统管理员使用管理账号',
    kind: 'INVARIANT',
    on: ['AdminAccount'],
    docRef: 'DOC-02 §7.2 第 11 条',
    implStatus: 'IMPLEMENTED',
    rule: '系统管理员使用管理账号，不在人员库中，没有业务角色；看不到评分模型、分数与意见。',
    implementedBy: at(PERMISSIONS, 'rolesOf'),
  },
  {
    name: 'personHasOneAccount',
    label: '人员与账号一对一',
    kind: 'INVARIANT',
    on: ['Person', 'Account'],
    docRef: 'DOC-02 §7.2 第 12 条',
    implStatus: 'PARTIAL',
    rule: '每个人员恰有一个账号。',
    implementedBy: at(FILE, 'checkPeopleInvariants'),
  },
];

export const peopleActions: ActionDef<Facts>[] = [
  {
    name: 'addPerson',
    label: '新增人员',
    on: 'Person',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'IMPLEMENTED',
    params: {
      name: p('姓名', str, true, 'BIZ_ADMIN'),
      deptCode: p('部门', str, true, 'BIZ_ADMIN'),
      industryCode: p('行业', str, true, 'BIZ_ADMIN'),
      loginName: p('登录名', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [block('loginUnique', '登录名不重复', 'IMPLEMENTED')],
    effects: ['新增人员', '同时开账号，初始口令照现行方式提供，首次登录须修改'],
    audit: '记录新增人、时间与人员',
    implementedBy: [
      at(`${APP}/users.ts`, 'createUser'),
      at(`${APP}/users-import.ts`, 'importUsers'),
    ],
  },
  {
    name: 'setRoles',
    label: '维护角色',
    on: 'Person',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'IMPLEMENTED',
    params: {
      personId: p('人员', ref('Person'), true, 'BIZ_ADMIN'),
      roles: p('角色', listOf(oneOf('LEADER', 'EXPERT')), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('leaderExclusive', '领导不兼任其他业务角色，也不是项目人员', 'IMPLEMENTED'),
    ],
    effects: [
      '人员的领导、专家角色更新；专家库是有专家角色的人员',
      '业务管理员角色由系统管理员授权',
    ],
    audit: '记录维护人、时间与前后角色',
    implementedBy: [
      at(`${APP}/users.ts`, 'updateUser'),
      at(`${APP}/expert-pool.ts`, 'setExpertProfile'),
    ],
  },
  {
    name: 'resetPassword',
    label: '重置口令',
    on: 'Account',
    actor: 'SYS_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'IMPLEMENTED',
    params: { accountId: p('账号或管理账号', str, true, 'SYS_ADMIN') },
    preconditions: [],
    effects: ['新的初始口令，下次登录须修改'],
    audit: '记录操作人、时间与账号',
    implementedBy: [at(`${APP}/users.ts`, 'resetUserPassword')],
  },
  {
    name: 'grantBizAdmin',
    label: '授权业务管理员',
    on: 'Person',
    actor: 'SYS_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'IMPLEMENTED',
    params: {
      personId: p('人员', ref('Person'), true, 'SYS_ADMIN'),
      granted: p('是否业务管理员', bool, true, 'SYS_ADMIN'),
    },
    preconditions: [block('notLeader', '人员没有领导角色', 'IMPLEMENTED')],
    effects: ['人员得到或失去业务管理员角色'],
    audit: '记录授权人、时间、人员与前后角色',
    implementedBy: [at(`${APP}/users.ts`, 'setBizAdmin')],
  },
  {
    name: 'editAiModelConfig',
    label: '配置 AI 模型',
    on: 'AiModelConfig',
    actor: 'SYS_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'IMPLEMENTED',
    params: {
      displayName: p('显示名称', str, true, 'SYS_ADMIN'),
      baseUrl: p('接口地址', str, true, 'SYS_ADMIN'),
      modelName: p('模型标识', str, true, 'SYS_ADMIN'),
      apiKey: p('密钥', str, false, 'SYS_ADMIN'),
    },
    preconditions: [
      block('fieldsPresent', '显示名称、接口地址、模型标识不为空；新增时密钥不为空', 'IMPLEMENTED'),
      block('keyReentered', '改了接口地址时须重新填写密钥', 'IMPLEMENTED'),
    ],
    effects: ['模型配置新增、修改、删除或调整次序；密钥加密保存'],
    audit: '记录操作人、时间与配置的前后内容，不记录密钥',
    implementedBy: [at(`${APP}/models.ts`, 'createModel'), at(`${APP}/models.ts`, 'updateModel')],
  },
  {
    name: 'setAccountStatus',
    label: '启用与停用账号',
    on: 'Account',
    actor: 'SYS_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'IMPLEMENTED',
    params: {
      accountId: p('账号或管理账号', str, true, 'SYS_ADMIN'),
      status: p('状态', oneOf('ACTIVE', 'DISABLED'), true, 'SYS_ADMIN'),
    },
    preconditions: [block('notSelf', '不能停用当前登录的账号', 'IMPLEMENTED')],
    effects: ['账号状态更新；停用的账号不能登录'],
    audit: '记录操作人、时间、账号与前后状态',
    implementedBy: [at(`${APP}/users.ts`, 'setUserStatus')],
  },
  {
    name: 'editAdminAccount',
    label: '维护管理账号',
    on: 'AdminAccount',
    actor: 'SYS_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'IMPLEMENTED',
    params: {
      loginName: p('登录名', str, true, 'SYS_ADMIN'),
      displayName: p('名称', str, true, 'SYS_ADMIN'),
    },
    preconditions: [block('loginUnique', '登录名与人员账号、其他管理账号都不重复', 'IMPLEMENTED')],
    effects: ['新增或修改管理账号，初始口令照现行方式提供'],
    audit: '记录操作人、时间与管理账号',
    implementedBy: [
      at(`${APP}/users.ts`, 'createAdminAccount'),
      at(`${APP}/users.ts`, 'updateAdminAccount'),
    ],
  },
];
