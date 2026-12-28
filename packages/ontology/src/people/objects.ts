/**
 * 人员与权限的对象与关系（DOC-02 §4.6）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, listOf, oneOf, p, ref, str } from '../define.ts';

export const Person: ObjectDef = {
  name: 'Person',
  label: '人员',
  description: '全机构一个人员库',
  docRef: 'DOC-02 §4.6',
  implStatus: 'PARTIAL',
  implNote:
    '现行人员与账号同表，由系统管理员维护；领导角色、按范围的兼任冲突与业务管理员维护人员待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    name: p('姓名', str, true, 'BIZ_ADMIN'),
    deptCode: p('部门', str, true, 'BIZ_ADMIN', '回避用'),
    industryCode: p('行业', str, true, 'BIZ_ADMIN', '回避用'),
    jobGrade: p('职级', str, false, 'BIZ_ADMIN', '只记录'),
    roles: p(
      '角色',
      listOf(oneOf('LEADER', 'BIZ_ADMIN', 'EXPERT')),
      true,
      'BIZ_ADMIN',
      '可空；项目人员由项目人员关系推出；专家库是有专家角色的人员',
    ),
  },
};

export const Account: ObjectDef = {
  name: 'Account',
  label: '账号',
  description: '人员登录本应用的账号，每位人员一个',
  docRef: 'DOC-02 §4.6',
  implStatus: 'PARTIAL',
  implNote: '现行账号就是人员表本身，权限也记在账号上。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    personId: p('人员', ref('Person'), true, 'SYSTEM', '一对一'),
    loginName: p('登录名', str, true, 'SYSTEM', '唯一'),
    status: p('状态', oneOf('ACTIVE', 'DISABLED'), true, 'SYS_ADMIN'),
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

export const AdminAccount: ObjectDef = {
  name: 'AdminAccount',
  label: '管理账号',
  description: '系统管理员的账号；不在人员库中，没有业务角色',
  docRef: 'DOC-02 §4.6',
  implStatus: 'PLANNED',
  implNote: '现行系统管理员是人员账号上的一项权限。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    loginName: p('登录名', str, true, 'SYSTEM', '唯一，与人员的登录名不重复'),
    displayName: p('名称', str, true, 'SYS_ADMIN'),
    status: p('状态', oneOf('ACTIVE', 'DISABLED'), true, 'SYS_ADMIN'),
    mustChangePassword: p('须改口令', bool, true, 'SYSTEM'),
  },
};

export const peopleObjects: ObjectDef[] = [Person, Account, AdminAccount];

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
