/**
 * 人员、业务身份与账号（DOC-00 §3.12）：一个人员库；专家是人员上的标记，专家库是视图；
 * 项目人员是人员 × 项目的关系；人员与账号一对一，权限挂在账号上。
 */
import type { ActionDef, LogicDef, ObjectDef, RelationDef } from '../kernel.ts';
import { bool, listOf, oneOf, p, ref, str } from '../define.ts';

export const Person: ObjectDef = {
  name: 'Person',
  label: '人员',
  description: '全机构一个人员库；业务管理员在人员管理里维护。业务身份可以兼任。',
  docRef: 'DOC-00 §3.12',
  implStatus: 'PARTIAL',
  implNote:
    '现行人员与账号同表（sys_user），由系统管理员维护；专家标记与业务管理员维护人员待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    name: p('姓名', str, true, 'BIZ_ADMIN'),
    deptCode: p('部门', str, true, 'BIZ_ADMIN', '回避的冲突域'),
    industryCode: p('行业', str, true, 'BIZ_ADMIN', '回避的冲突域'),
    jobGrade: p('职级', str, false, 'BIZ_ADMIN', '只记录，暂不参与回避或分派'),
    businessTags: p(
      '业务身份',
      listOf(oneOf('EXPERT')),
      true,
      'BIZ_ADMIN',
      '专家库是带专家标记的人员视图',
    ),
  },
};

export const Account: ObjectDef = {
  name: 'Account',
  label: '账号',
  description: '每个人员恰有一个账号；系统管理员负责停用、重置口令与授予权限。',
  docRef: 'DOC-00 §3.12',
  implStatus: 'PARTIAL',
  implNote: '现行账号就是人员表本身；拆成人员与账号、新增人员时同时开账号待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    personId: p('人员', ref('Person'), true, 'SYSTEM', '一对一'),
    loginName: p('登录名', str, true, 'SYSTEM'),
    status: p('状态', oneOf('ACTIVE', 'DISABLED'), true, 'SYS_ADMIN'),
    permissions: p(
      '权限',
      listOf(oneOf('BIZ_ADMIN', 'SYS_ADMIN')),
      true,
      'SYS_ADMIN',
      '可空；人员管理里只显示',
    ),
    mustChangePassword: p('须改初始口令', bool, true, 'SYSTEM', '初始口令照现行方式提供'),
  },
  states: [
    {
      name: 'accountStatus',
      label: '账号状态',
      property: 'status',
      states: [
        { code: 'ACTIVE', label: '启用' },
        { code: 'DISABLED', label: '停用' },
      ],
      initial: 'ACTIVE',
      transitions: [
        { from: 'ACTIVE', to: 'DISABLED', by: '系统管理员停用' },
        { from: 'DISABLED', to: 'ACTIVE', by: '系统管理员启用' },
      ],
    },
  ],
};

export const ProjectMember: ObjectDef = {
  name: 'ProjectMember',
  label: '项目人员',
  description: '人员 × 项目，角色为负责人或成员；供回避判断与查看权限。',
  docRef: 'DOC-00 §3.12',
  implStatus: 'IMPLEMENTED',
  properties: {
    projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
    personId: p('人员', ref('Person'), true, 'BIZ_ADMIN'),
    role: p('角色', oneOf('OWNER', 'MEMBER'), true, 'BIZ_ADMIN'),
  },
};

export const peopleObjects: ObjectDef[] = [Person, Account, ProjectMember];

export const peopleRelations: RelationDef[] = [
  {
    name: 'accountOfPerson',
    label: '账号属于人员',
    from: 'Account',
    to: 'Person',
    cardinality: 'ONE_TO_ONE',
    required: true,
    viaProperty: 'personId',
    note: '所有人员都必须有账号',
  },
  {
    name: 'memberProject',
    label: '项目人员的项目',
    from: 'ProjectMember',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
  {
    name: 'memberPerson',
    label: '项目人员的人员',
    from: 'ProjectMember',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'personId',
  },
];

/** 人员与账号一对一，系统管理员不能有专家标记 */
export function checkPeopleInvariants(s: {
  persons: readonly { id: string; businessTags: readonly string[] }[];
  accounts: readonly { personId: string; permissions: readonly string[] }[];
}): { invariant: string; message: string }[] {
  const out: { invariant: string; message: string }[] = [];
  const count = new Map<string, number>();
  for (const a of s.accounts) count.set(a.personId, (count.get(a.personId) ?? 0) + 1);
  const tags = new Map(s.persons.map((x) => [x.id, x.businessTags]));
  for (const person of s.persons) {
    const n = count.get(person.id) ?? 0;
    if (n !== 1)
      out.push({ invariant: 'personHasOneAccount', message: `人员 ${person.id} 有 ${n} 个账号` });
  }
  for (const a of s.accounts) {
    if (a.permissions.includes('SYS_ADMIN') && tags.get(a.personId)?.includes('EXPERT')) {
      out.push({
        invariant: 'sysAdminNotExpert',
        message: `系统管理员 ${a.personId} 不能有专家标记`,
      });
    }
  }
  return out;
}

const FILE = 'packages/ontology/src/people/model.ts';

export const peopleLogic: LogicDef[] = [
  {
    name: 'avoidance',
    label: '回避判断',
    kind: 'DERIVED',
    on: ['Person', 'Project', 'ProjectMember'],
    docRef: 'DOC-00 §3.12',
    implStatus: 'IMPLEMENTED',
    rule: '专家 × 项目统一评估，同行业、同部门、是项目人员，任一命中即回避。',
    implementedBy: {
      file: 'packages/domain/src/tasks/avoidance.ts',
      exportName: 'evaluateAvoidance',
    },
  },
  {
    name: 'personHasOneAccount',
    label: '人员与账号一对一',
    kind: 'INVARIANT',
    on: ['Person', 'Account'],
    docRef: 'DOC-00 §5.5 第 18 条',
    implStatus: 'PARTIAL',
    rule: '每个人员恰有一个账号（现行人员即账号，天然成立；拆开后须保证）。',
    implementedBy: { file: FILE, exportName: 'checkPeopleInvariants' },
  },
  {
    name: 'sysAdminNotExpert',
    label: '系统管理员不当专家、看不到分数',
    kind: 'INVARIANT',
    on: ['Account', 'Person'],
    docRef: 'DOC-00 §5.5 第 18 条',
    implStatus: 'IMPLEMENTED',
    rule: '有系统管理员权限的账号，其人员不能有专家标记；系统管理员看不到评分模型、分数与意见。',
    implementedBy: { file: FILE, exportName: 'checkPeopleInvariants' },
  },
];

export interface AddPersonContext {
  loginNameTaken: boolean;
}

export const addPerson: ActionDef<AddPersonContext> = {
  name: 'addPerson',
  label: '新增人员（同时开账号）',
  on: 'Person',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.12',
  implStatus: 'PARTIAL',
  params: {
    name: p('姓名', str, true, 'BIZ_ADMIN'),
    deptCode: p('部门', str, true, 'BIZ_ADMIN'),
    industryCode: p('行业', str, true, 'BIZ_ADMIN'),
    loginName: p('登录名', str, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'loginUnique',
      level: 'BLOCK',
      label: '登录名不重复',
      implStatus: 'IMPLEMENTED',
      holds: (c) => !c.loginNameTaken,
    },
  ],
  effects: ['新增人员', '同时开账号，初始口令照现行方式提供，首次登录须修改'],
  audit: '记录新增人、时间与人员',
  implementedBy: [{ file: 'packages/application/src/users.ts', exportName: 'createUser' }],
};

export interface AccountAdminContext {
  actorIsSysAdmin: boolean;
}

export const resetPassword: ActionDef<AccountAdminContext> = {
  name: 'resetPassword',
  label: '重置口令',
  on: 'Account',
  actor: 'SYS_ADMIN',
  docRef: 'DOC-00 §3.12',
  implStatus: 'IMPLEMENTED',
  params: { accountId: p('账号', ref('Account'), true, 'SYS_ADMIN') },
  preconditions: [
    {
      id: 'sysAdmin',
      level: 'BLOCK',
      label: '由系统管理员执行',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.actorIsSysAdmin,
    },
  ],
  effects: ['生成新的初始口令，首次登录须修改'],
  audit: '记录操作人、时间与账号',
  implementedBy: [{ file: 'packages/application/src/users.ts', exportName: 'resetUserPassword' }],
};

export interface GrantPermissionContext {
  actorIsSysAdmin: boolean;
  grantsSysAdminToExpert: boolean;
}

export const grantPermission: ActionDef<GrantPermissionContext> = {
  name: 'grantPermission',
  label: '授予或收回权限、停用账号',
  on: 'Account',
  actor: 'SYS_ADMIN',
  docRef: 'DOC-00 §3.12',
  implStatus: 'PARTIAL',
  params: {
    accountId: p('账号', ref('Account'), true, 'SYS_ADMIN'),
    permissions: p('权限', listOf(oneOf('BIZ_ADMIN', 'SYS_ADMIN')), true, 'SYS_ADMIN'),
  },
  preconditions: [
    {
      id: 'sysAdmin',
      level: 'BLOCK',
      label: '由系统管理员执行',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.actorIsSysAdmin,
    },
    {
      id: 'notExpert',
      level: 'BLOCK',
      label: '不把系统管理员权限授给有专家标记的人员',
      implStatus: 'IMPLEMENTED',
      holds: (c) => !c.grantsSysAdminToExpert,
    },
  ],
  effects: ['更新账号的权限或状态'],
  audit: '记录操作人、时间、账号与前后权限',
  implementedBy: [{ file: 'packages/application/src/users.ts', exportName: 'updateUser' }],
};

export const peopleActions = [addPerson, resetPassword, grantPermission] as ActionDef<unknown>[];
