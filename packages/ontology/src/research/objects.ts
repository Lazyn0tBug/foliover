/**
 * 研发管理的对象与关系（DOC-02 §4.1）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 * 子环节一侧的对象在 nodes.ts。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, str, time } from '../define.ts';
import { nodeObjects, nodeRelations } from './nodes.ts';

export const ProjectSet: ObjectDef = {
  name: 'ProjectSet',
  label: '项目集',
  description: '机构统一审批的一批科创项目，研发管理的工作对象',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PARTIAL',
  implNote: '现行为批次；状态（研发管理中、已结束）待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    setCode: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN', '如「25 年第一批」'),
    approvedAt: p('批复日期', time, false, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    status: p('状态', oneOf('ACTIVE', 'ENDED'), true, 'DERIVED', '由项目集是否结束推出'),
  },
  states: [
    {
      name: 'projectSetStatus',
      label: '项目集状态',
      property: 'status',
      states: [
        { code: 'ACTIVE', label: '研发管理中' },
        { code: 'ENDED', label: '已结束' },
      ],
      initial: 'ACTIVE',
      transitions: [{ from: 'ACTIVE', to: 'ENDED', by: '每个项目的结局都不是进行中' }],
    },
  ],
};

export const Project: ObjectDef = {
  name: 'Project',
  label: '项目',
  description: '项目集中的一个科创项目',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PARTIAL',
  implNote: '现行项目必属一个批次；当前环节按评审推出，结局（未立项、研发中止）待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectCode: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    description: p('说明', str, false, 'BIZ_ADMIN'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN', '建立后不改'),
    deptCode: p('部门', str, true, 'BIZ_ADMIN', '回避用'),
    industryCode: p('行业', str, true, 'BIZ_ADMIN', '回避用'),
    ownerId: p('负责人', ref('Person'), true, 'BIZ_ADMIN'),
    visibilityScope: p(
      '可见范围',
      oneOf('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED'),
      true,
      'BIZ_ADMIN',
    ),
    currentStage: p('当前环节', ref('Stage'), false, 'DERIVED', '关口环节；结局不是进行中时为空'),
    inDailyManagement: p('在日常管理中', bool, true, 'DERIVED'),
    outcome: p(
      '结局',
      oneOf('ONGOING', 'DELIVERED', 'NOT_INITIATED', 'TERMINATED'),
      true,
      'DERIVED',
    ),
  },
  states: [
    {
      name: 'projectOutcome',
      label: '项目结局',
      property: 'outcome',
      states: [
        { code: 'ONGOING', label: '进行中' },
        { code: 'DELIVERED', label: '已交付' },
        { code: 'NOT_INITIATED', label: '未立项' },
        { code: 'TERMINATED', label: '研发中止' },
      ],
      initial: 'ONGOING',
      transitions: [
        { from: 'ONGOING', to: 'DELIVERED', by: '交付确认完成' },
        { from: 'ONGOING', to: 'NOT_INITIATED', by: '立项确认登记未立项，或判定终止立项' },
        { from: 'ONGOING', to: 'TERMINATED', by: '判定研发中止' },
      ],
    },
  ],
};

export const ProjectMember: ObjectDef = {
  name: 'ProjectMember',
  label: '项目人员',
  description: '项目的负责人与成员',
  docRef: 'DOC-02 §4.1',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
    personId: p('人员', ref('Person'), true, 'BIZ_ADMIN'),
    role: p('角色', oneOf('OWNER', 'MEMBER'), true, 'BIZ_ADMIN', '每个项目一位负责人'),
  },
};

export const Stage: ObjectDef = {
  name: 'Stage',
  label: '环节',
  description: '研发管理的五个阶段：立项、日常管理、初验、终验、交付',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PARTIAL',
  implNote: '现行有环节目录；结束点按确认节点核对待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    stageCode: p(
      '编码',
      str,
      true,
      'BIZ_ADMIN',
      '立项 `INITIATION`、日常管理 `DAILY`、初验 `INITIAL_ACCEPTANCE`、终验 `FINAL_ACCEPTANCE`、交付 `DELIVERY`',
    ),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN', '严格递增'),
    stageType: p('类型', oneOf('GATE', 'CONTINUOUS'), true, 'BIZ_ADMIN'),
    exitNodeCodes: p(
      '结束点',
      listOf(ref('NodeDef')),
      false,
      'BIZ_ADMIN',
      '关口环节以这些确认都完成为结束；持续环节为空',
    ),
    isActive: p('启用', bool, true, 'BIZ_ADMIN'),
  },
};

export const NodeDef: ObjectDef = {
  name: 'NodeDef',
  label: '子环节约定',
  description: '一种子环节的基础约定，例如「初验评审」',
  docRef: 'DOC-02 §4.1',
  implStatus: 'PARTIAL',
  implNote: '现行只有评审种类；扩大为全部子环节的约定待实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    nodeCode: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    stageCode: p('环节', ref('Stage'), true, 'BIZ_ADMIN'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN', '只提示，不拦截'),
    nodeType: p(
      '节点类型',
      oneOf('PRE', 'OPERATION', 'CONFIRM', 'VIRTUAL_CONFIRM'),
      true,
      'BIZ_ADMIN',
    ),
    operationKind: p(
      '操作种类',
      oneOf('REVIEW', 'CHECK', 'CAPABILITY_INTAKE'),
      false,
      'BIZ_ADMIN',
      '操作节点必填',
    ),
    reviewMode: p(
      '评审方式',
      oneOf('EXPERT_GROUP', 'FORMAL_MEETING'),
      false,
      'BIZ_ADMIN',
      '评审必填',
    ),
    checkKind: p(
      '检查种类',
      oneOf('MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME'),
      false,
      'BIZ_ADMIN',
      '检查必填',
    ),
    confirmOptions: p(
      '登记项',
      listOf(str),
      false,
      'BIZ_ADMIN',
      '确认登记可选的结果，如「已立项、未立项」',
    ),
    defaultRubricId: p('默认评分模型', ref('RubricModel'), false, 'BIZ_ADMIN', '评审用'),
    requiredExperts: p(
      '专家人数',
      int,
      false,
      'BIZ_ADMIN',
      '专家组评审为每个项目的人数，正式评审会为每场的人数',
    ),
    allowRevoke: p('允许撤回', bool, true, 'BIZ_ADMIN', '初验评审、终验评审为否'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN', '停用的约定不再复制给新的项目集'),
  },
};

export const researchObjects: ObjectDef[] = [
  ProjectSet,
  Project,
  ProjectMember,
  Stage,
  NodeDef,
  ...nodeObjects,
];

export const researchRelations: RelationDef[] = [
  {
    name: 'projectProjectSet',
    label: '项目的项目集',
    from: 'Project',
    to: 'ProjectSet',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectSetId',
  },
  {
    name: 'projectOwner',
    label: '项目的负责人',
    from: 'Project',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'ownerId',
  },
  {
    name: 'projectCurrentStage',
    label: '项目的当前环节',
    from: 'Project',
    to: 'Stage',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'currentStage',
  },
  {
    name: 'projectMemberProject',
    label: '项目人员的项目',
    from: 'ProjectMember',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
  {
    name: 'projectMemberPerson',
    label: '项目人员的人员',
    from: 'ProjectMember',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'personId',
  },
  {
    name: 'stageExitNodeCodes',
    label: '环节的结束点',
    from: 'Stage',
    to: 'NodeDef',
    cardinality: 'MANY_TO_MANY',
    required: false,
    viaProperty: 'exitNodeCodes',
  },
  {
    name: 'nodeDefStageCode',
    label: '子环节约定的环节',
    from: 'NodeDef',
    to: 'Stage',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'stageCode',
  },
  {
    name: 'nodeDefDefaultRubric',
    label: '子环节约定的默认评分模型',
    from: 'NodeDef',
    to: 'RubricModel',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'defaultRubricId',
  },
  ...nodeRelations,
];
