/**
 * 人员与账号的不变量与动作（DOC-02 §7.2、§8.6）。
 */
import type { ActionDef, LogicDef } from '../kernel.ts';
import { at, block, bool, listOf, oneOf, p, ref, str, type Facts } from '../define.ts';

const FILE = 'packages/ontology/src/people/model.ts';
const APP = 'packages/application/src';

export interface PeopleSnapshot {
  persons: readonly { id: string; isExpert: boolean }[];
  accounts: readonly { id: string; personId: string; isSysAdmin: boolean }[];
}

/** 每个人员恰有一个账号；有系统管理员权限的账号，其人员没有专家身份 */
export function checkPeopleInvariants(s: PeopleSnapshot): string[] {
  const out: string[] = [];
  const count = new Map<string, number>();
  for (const a of s.accounts) count.set(a.personId, (count.get(a.personId) ?? 0) + 1);
  for (const person of s.persons) {
    const n = count.get(person.id) ?? 0;
    if (n !== 1) out.push(`人员 ${person.id} 有 ${n} 个账号`);
  }
  const experts = new Set(s.persons.filter((x) => x.isExpert).map((x) => x.id));
  for (const a of s.accounts) {
    if (a.isSysAdmin && experts.has(a.personId))
      out.push(`系统管理员账号 ${a.id} 的人员有专家身份`);
  }
  return out;
}

export const peopleLogic: LogicDef[] = [
  {
    name: 'sysAdminNotExpert',
    label: '系统管理员不当专家、看不到分数',
    kind: 'INVARIANT',
    on: ['Account', 'Person'],
    docRef: 'DOC-02 §7.2 第 9 条',
    implStatus: 'IMPLEMENTED',
    rule: '有系统管理员权限的账号，其人员没有专家身份；系统管理员看不到评分模型、分数与意见。',
    implementedBy: at(FILE, 'checkPeopleInvariants'),
  },
  {
    name: 'personHasOneAccount',
    label: '人员与账号一对一',
    kind: 'INVARIANT',
    on: ['Person', 'Account'],
    docRef: 'DOC-02 §7.2 第 10 条',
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
    implStatus: 'PARTIAL',
    params: {
      name: p('姓名', str, true, 'BIZ_ADMIN'),
      deptCode: p('部门', str, true, 'BIZ_ADMIN'),
      industryCode: p('行业', str, true, 'BIZ_ADMIN'),
      loginName: p('登录名', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [block('loginUnique', '登录名不重复', 'IMPLEMENTED')],
    effects: ['新增人员', '同时开账号，初始口令照现行方式提供，首次登录须修改'],
    audit: '记录新增人、时间与人员',
    implementedBy: [at(`${APP}/users.ts`, 'createUser')],
  },
  {
    name: 'setExpert',
    label: '维护专家身份',
    on: 'Person',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'PARTIAL',
    params: {
      personId: p('人员', ref('Person'), true, 'BIZ_ADMIN'),
      isExpert: p('是否专家', bool, true, 'BIZ_ADMIN'),
    },
    preconditions: [block('notSysAdmin', '不给系统管理员专家身份', 'IMPLEMENTED')],
    effects: ['业务身份更新'],
    audit: '记录维护人、时间与前后身份',
    implementedBy: [at(`${APP}/expert-pool.ts`, 'setExpertProfile')],
  },
  {
    name: 'resetPassword',
    label: '重置口令',
    on: 'Account',
    actor: 'SYS_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'IMPLEMENTED',
    params: { accountId: p('账号', ref('Account'), true, 'SYS_ADMIN') },
    preconditions: [],
    effects: ['新的初始口令，下次登录须修改'],
    audit: '记录操作人、时间与账号',
    implementedBy: [at(`${APP}/users.ts`, 'resetUserPassword')],
  },
  {
    name: 'grantPermission',
    label: '授权与停用',
    on: 'Account',
    actor: 'SYS_ADMIN',
    docRef: 'DOC-02 §8.6',
    implStatus: 'PARTIAL',
    params: {
      accountId: p('账号', ref('Account'), true, 'SYS_ADMIN'),
      permissions: p('权限', listOf(oneOf('BIZ_ADMIN', 'SYS_ADMIN')), true, 'SYS_ADMIN'),
      status: p('状态', oneOf('ACTIVE', 'DISABLED'), true, 'SYS_ADMIN'),
    },
    preconditions: [block('notExpert', '不把系统管理员权限授给有专家身份的人员', 'IMPLEMENTED')],
    effects: ['权限或账号状态更新'],
    audit: '记录操作人、时间、账号与前后权限',
    implementedBy: [at(`${APP}/users.ts`, 'updateUser')],
  },
];
