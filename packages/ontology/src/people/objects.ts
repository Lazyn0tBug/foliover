/**
 * 人员与权限的对象与关系（DOC-02 §4.6）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, str } from '../define.ts';

export const Person: ObjectDef = {
  name: 'Person',
  label: '人员',
  description: '全机构一个人员库',
  docRef: 'DOC-02 §4.6',
  implStatus: 'IMPLEMENTED',
  implNote:
    '人员与账号同表存储，一行一人；业务管理员维护人员与领导、专家角色，系统管理员授权业务管理员；不依赖范围与按范围的兼任冲突均已实施。',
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
      ['BIZ_ADMIN', 'SYS_ADMIN'],
      '可空；业务管理员由系统管理员授权；项目人员由项目人员关系推出',
    ),
  },
};

export const Account: ObjectDef = {
  name: 'Account',
  label: '账号',
  description: '人员登录本应用的账号，每位人员一个',
  docRef: 'DOC-02 §4.6',
  implStatus: 'IMPLEMENTED',
  implNote: '账号与人员同表存储，一行一人；能力按人员的角色计算，不另记在账号上。',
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
  description: '系统管理员的账号；不在人员库中，没有业务角色；负责系统设置与授权业务管理员',
  docRef: 'DOC-02 §4.6',
  implStatus: 'IMPLEMENTED',
  implNote: '与人员的账号同表存储，以账号种类区分；不出现在人员库与专家库中。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    loginName: p('登录名', str, true, 'SYSTEM', '唯一，与人员的登录名不重复'),
    displayName: p('名称', str, true, 'SYS_ADMIN'),
    status: p('状态', oneOf('ACTIVE', 'DISABLED'), true, 'SYS_ADMIN'),
    mustChangePassword: p('须改口令', bool, true, 'SYSTEM'),
  },
};

export const AiModelConfig: ObjectDef = {
  name: 'AiModelConfig',
  label: 'AI 模型配置',
  description: '本应用调用的大模型接口，例如解析评分表所用的模型；由系统管理员配置',
  docRef: 'DOC-02 §4.6',
  implStatus: 'IMPLEMENTED',
  implNote: '现行为模型配置（models）。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    displayName: p('显示名称', str, true, 'SYS_ADMIN'),
    baseUrl: p('接口地址', str, true, 'SYS_ADMIN'),
    modelName: p('模型标识', str, true, 'SYS_ADMIN'),
    apiKeyMask: p('密钥（遮蔽）', str, true, 'SYSTEM', '密钥加密保存，只显示遮蔽后的样子'),
    timeoutMs: p('超时（毫秒）', int, true, 'SYS_ADMIN'),
    sortOrder: p('次序', int, true, 'SYS_ADMIN', '按次序选用'),
  },
};

export const peopleObjects: ObjectDef[] = [Person, Account, AdminAccount, AiModelConfig];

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
