/**
 * 人员与权限的对象与关系（DOC-02 §4.5）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, listOf, oneOf, p, ref, str } from '../define.ts';

export const Person: ObjectDef = {
  name: 'Person',
  label: '人员',
  description: '全机构一个人员库',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PARTIAL',
  implNote: '现行人员与账号同表，由系统管理员维护；专家身份与业务管理员维护人员待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    name: p('姓名', str, true, 'BIZ_ADMIN'),
    deptCode: p('部门', str, true, 'BIZ_ADMIN', '回避用'),
    industryCode: p('行业', str, true, 'BIZ_ADMIN', '回避用'),
    jobGrade: p('职级', str, false, 'BIZ_ADMIN', '只记录'),
    businessTags: p(
      '业务身份',
      listOf(oneOf('EXPERT')),
      true,
      'BIZ_ADMIN',
      '可空；专家库是有专家身份的人员',
    ),
  },
};

export const Account: ObjectDef = {
  name: 'Account',
  label: '账号',
  description: '人员登录本应用的账号，每位人员一个',
  docRef: 'DOC-02 §4.5',
  implStatus: 'PARTIAL',
  implNote: '现行账号就是人员表本身。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    personId: p('人员', ref('Person'), true, 'SYSTEM', '一对一'),
    loginName: p('登录名', str, true, 'SYSTEM', '唯一'),
    status: p('状态', oneOf('ACTIVE', 'DISABLED'), true, 'SYS_ADMIN'),
    permissions: p('权限', listOf(oneOf('BIZ_ADMIN', 'SYS_ADMIN')), true, 'SYS_ADMIN', '可空'),
    mustChangePassword: p('须改口令', bool, true, 'SYSTEM', '初始口令照现行方式提供'),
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

export const peopleObjects: ObjectDef[] = [Person, Account];

export const peopleRelations: RelationDef[] = [
  {
    name: 'accountPerson',
    label: '账号的人员',
    from: 'Account',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'personId',
  },
];
