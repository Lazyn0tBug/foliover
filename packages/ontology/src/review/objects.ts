/**
 * 切片样例：评审三层与执行节点的对象与关系（DOC-00 §3.6~3.8、§6.3）。
 * 切片之外、被它们引用的对象只写名称与文档位置，属性在补齐全部对象时再写。
 */
import type { ObjectDef, PropertyDef, PropertyType, RelationDef } from '../kernel.ts';

const str: PropertyType = { kind: 'string' };
const int: PropertyType = { kind: 'integer' };
const bool: PropertyType = { kind: 'boolean' };
const time: PropertyType = { kind: 'datetime' };
const ref = (object: string): PropertyType => ({ kind: 'ref', object });

function p(
  label: string,
  type: PropertyType,
  required: boolean,
  maintainedBy: PropertyDef['maintainedBy'],
  note?: string,
): PropertyDef {
  return note
    ? { label, type, required, maintainedBy, note }
    : { label, type, required, maintainedBy };
}

function outside(
  name: string,
  label: string,
  docRef: string,
  implStatus: ObjectDef['implStatus'],
): ObjectDef {
  return {
    name,
    label,
    description: '切片之外的对象，属性待补齐',
    docRef,
    implStatus,
    outsideSlice: true,
    properties: {},
  };
}

export const sliceExternalObjects: ObjectDef[] = [
  outside('ProjectSet', '项目集', 'DOC-00 §3.1', 'PARTIAL'),
  outside('Project', '项目', 'DOC-00 §3.2', 'IMPLEMENTED'),
  outside('ReviewKind', '评审种类', 'DOC-00 §3.4', 'PARTIAL'),
  outside('Person', '人员', 'DOC-00 §3.12', 'PARTIAL'),
  outside('Task', '任务', 'DOC-00 §3.13', 'IMPLEMENTED'),
  outside('ManagementMaterial', '研发管理材料', 'DOC-00 §3.9', 'PLANNED'),
  outside('RubricBaseline', '评分模型基线', 'DOC-00 §6.2', 'IMPLEMENTED'),
];

export const ReviewActivity: ObjectDef = {
  name: 'ReviewActivity',
  label: '评审活动',
  description: '项目集 × 评审种类，唯一。评审基线与结果归在这一层，各场评审会共用。',
  docRef: 'DOC-00 §3.6',
  implStatus: 'PLANNED',
  implNote: '现行没有这一层，评分模型基线与结果挂在现行的「评审」（即评审会）上。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN'),
    kindCode: p('评审种类', ref('ReviewKind'), true, 'BIZ_ADMIN'),
    stageCode: p('环节', str, true, 'DERIVED', '取自评审种类'),
    title: p('名称', str, true, 'BIZ_ADMIN'),
    rubricBaselineId: p(
      '评审基线',
      ref('RubricBaseline'),
      false,
      'BIZ_ADMIN',
      '开评前为临时基线，首次开评时冻结',
    ),
    derivedFromActivityId: p('评分模型派生来源', ref('ReviewActivity'), false, 'BIZ_ADMIN'),
    isRequired: p('是否必需', bool, true, 'SYSTEM', '建立时从评审种类复制，以这一份为准'),
    allowRevoke: p('是否允许撤回', bool, true, 'SYSTEM', '建立时从评审种类复制；初验、终验为否'),
    managementMaterialKinds: p(
      '所需研发管理材料类别',
      { kind: 'list', of: str },
      true,
      'SYSTEM',
      '建立时从评审种类复制',
    ),
    status: p(
      '状态',
      { kind: 'enum', values: ['PLANNING', 'IN_PROGRESS', 'CLOSED'] },
      true,
      'SYSTEM',
    ),
  },
  states: [
    {
      name: 'activityStatus',
      label: '评审活动状态',
      property: 'status',
      states: [
        { code: 'PLANNING', label: '筹备' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'CLOSED', label: '已关闭' },
      ],
      initial: 'PLANNING',
      transitions: [
        { from: 'PLANNING', to: 'IN_PROGRESS', by: '任一评审项开评' },
        { from: 'IN_PROGRESS', to: 'CLOSED', by: '关闭（条件待定，DOC-00 第 8 节）' },
      ],
    },
  ],
};

export const ReviewSession: ObjectDef = {
  name: 'ReviewSession',
  label: '评审会',
  description: '评审活动在组织上的一场：一个时间、一组专家、一批参会项目、一次通知。',
  docRef: 'DOC-00 §3.7',
  implStatus: 'PARTIAL',
  implNote: '即现行的「评审」（Review）；挂到评审活动下、记每个项目需要的专家人数，待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    reviewActivityId: p('评审活动', ref('ReviewActivity'), true, 'BIZ_ADMIN'),
    sessionCode: p('编码', str, true, 'SYSTEM', '废弃后不复用'),
    title: p('名称', str, true, 'BIZ_ADMIN'),
    scheduledAt: p('时间', time, false, 'BIZ_ADMIN'),
    location: p('地点', str, false, 'BIZ_ADMIN'),
    expertsPerProject: p('每个项目需要的专家人数', int, true, 'BIZ_ADMIN'),
    noticeSentAt: p('通知发出时间', time, false, 'SYSTEM'),
    status: p(
      '状态',
      { kind: 'enum', values: ['PLANNING', 'IN_PROGRESS', 'CLOSED'] },
      true,
      'SYSTEM',
    ),
    createdBy: p('建立人', ref('Person'), true, 'SYSTEM'),
  },
  states: [
    {
      name: 'sessionStatus',
      label: '评审会状态',
      property: 'status',
      states: [
        { code: 'PLANNING', label: '筹备' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'CLOSED', label: '已关闭' },
      ],
      initial: 'PLANNING',
      transitions: [
        { from: 'PLANNING', to: 'IN_PROGRESS', by: '本场任一项目开评' },
        { from: 'IN_PROGRESS', to: 'CLOSED', by: '本场全部项目出分或撤回后，业务管理员关闭' },
      ],
    },
  ],
};

export const ReviewItem: ObjectDef = {
  name: 'ReviewItem',
  label: '评审项',
  description: '项目 × 评审活动，同一项目在一个评审活动里至多一个。结果与研发管理材料都绑定它。',
  docRef: 'DOC-00 §3.8',
  implStatus: 'PARTIAL',
  implNote:
    '现行为 Activity(activityType = REVIEW)，是项目 × 现行「评审」；改为项目 × 评审活动、增加「结束」，待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    reviewActivityId: p('评审活动', ref('ReviewActivity'), true, 'SYSTEM', '随项目集的项目建立'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM'),
    retryClosedAt: p('终止再评时间', time, false, 'BIZ_ADMIN', '终止再评须填原因并留审计'),
  },
  states: [
    {
      name: 'itemResult',
      label: '结果',
      derivedBy: 'reviewItemResult',
      states: [
        { code: 'PENDING', label: '待发起' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'PASSED', label: '通过' },
        { code: 'FAILED_RETRYABLE', label: '未通过可再评' },
        { code: 'FAILED_FINAL', label: '未通过不可再评' },
      ],
      initial: 'PENDING',
      transitions: [
        { from: 'PENDING', to: 'IN_PROGRESS', by: '开评' },
        { from: 'IN_PROGRESS', to: 'PASSED', by: '出分' },
        { from: 'IN_PROGRESS', to: 'FAILED_RETRYABLE', by: '出分' },
        { from: 'IN_PROGRESS', to: 'FAILED_FINAL', by: '出分（再评次数用完或不允许再评）' },
        { from: 'FAILED_RETRYABLE', to: 'IN_PROGRESS', by: '再评开评' },
        { from: 'FAILED_RETRYABLE', to: 'FAILED_FINAL', by: '终止再评' },
      ],
    },
    {
      name: 'itemEnded',
      label: '结束',
      derivedBy: 'reviewItemEnded',
      states: [
        { code: 'OPEN', label: '未结束' },
        { code: 'ENDED', label: '已结束' },
      ],
      initial: 'OPEN',
      transitions: [
        { from: 'OPEN', to: 'ENDED', by: '结果为终态，且所需研发管理材料在最后一轮出分后都已上传' },
      ],
    },
  ],
};

export const ReviewExecution: ObjectDef = {
  name: 'ReviewExecution',
  label: '执行节点',
  description: '评审项的一轮评审，接在分支链表上；记下在哪一场评审会进行。',
  docRef: 'DOC-00 §6.3',
  implStatus: 'PARTIAL',
  implNote: '分支链表、三项正交状态已实施；所在评审会与按评审活动开关撤回，待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    reviewItemId: p('评审项', ref('ReviewItem'), true, 'SYSTEM'),
    sessionId: p(
      '所在评审会',
      ref('ReviewSession'),
      true,
      'BIZ_ADMIN',
      '项目参加一场评审会，就是在该场新建一个执行节点',
    ),
    parentExecutionId: p('前一个有效节点', ref('ReviewExecution'), false, 'SYSTEM'),
    depth: p('主链深度', int, true, 'DERIVED'),
    lifecycleStatus: p(
      '完成态',
      { kind: 'enum', values: ['PREPARING', 'SCORING', 'COMPLETED'] },
      true,
      'SYSTEM',
    ),
    outcome: p(
      '结果',
      { kind: 'enum', values: ['PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL'] },
      false,
      'SYSTEM',
      '完成后才有',
    ),
    isRevoked: p('已撤回', bool, true, 'BIZ_ADMIN', '只有允许撤回的评审活动可以撤回'),
    startedAt: p('开评时间', time, false, 'SYSTEM', '当时的文档基线由它推出'),
    completedAt: p('出分时间', time, false, 'SYSTEM'),
  },
  states: [
    {
      name: 'lifecycle',
      label: '完成态',
      property: 'lifecycleStatus',
      states: [
        { code: 'PREPARING', label: '筹备中' },
        { code: 'SCORING', label: '专家评审中' },
        { code: 'COMPLETED', label: '已完成' },
      ],
      initial: 'PREPARING',
      transitions: [
        { from: 'PREPARING', to: 'SCORING', by: '开评' },
        { from: 'SCORING', to: 'COMPLETED', by: '出分，或打分中异常中止并撤回' },
      ],
    },
  ],
};

export const sliceObjects: ObjectDef[] = [
  ReviewActivity,
  ReviewSession,
  ReviewItem,
  ReviewExecution,
];

export const sliceRelations: RelationDef[] = [
  {
    name: 'activityOfSet',
    label: '评审活动属于项目集',
    from: 'ReviewActivity',
    to: 'ProjectSet',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectSetId',
    note: '项目集 × 评审种类唯一',
  },
  {
    name: 'activityOfKind',
    label: '评审活动属于评审种类',
    from: 'ReviewActivity',
    to: 'ReviewKind',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'kindCode',
  },
  {
    name: 'activityBaseline',
    label: '评审活动的评审基线',
    from: 'ReviewActivity',
    to: 'RubricBaseline',
    cardinality: 'ONE_TO_ONE',
    required: false,
    viaProperty: 'rubricBaselineId',
    note: '每个评审活动至多一个',
  },
  {
    name: 'sessionOfActivity',
    label: '评审会属于评审活动',
    from: 'ReviewSession',
    to: 'ReviewActivity',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'reviewActivityId',
  },
  {
    name: 'itemOfActivity',
    label: '评审项属于评审活动',
    from: 'ReviewItem',
    to: 'ReviewActivity',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'reviewActivityId',
    note: '评审活动 × 项目唯一',
  },
  {
    name: 'itemOfProject',
    label: '评审项属于项目',
    from: 'ReviewItem',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
    note: '项目须属于评审活动的项目集',
  },
  {
    name: 'executionOfItem',
    label: '执行节点属于评审项',
    from: 'ReviewExecution',
    to: 'ReviewItem',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'reviewItemId',
  },
  {
    name: 'executionInSession',
    label: '执行节点在评审会进行',
    from: 'ReviewExecution',
    to: 'ReviewSession',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'sessionId',
  },
  {
    name: 'executionParent',
    label: '执行节点接在前一个有效节点之后',
    from: 'ReviewExecution',
    to: 'ReviewExecution',
    cardinality: 'MANY_TO_ONE',
    required: false,
    viaProperty: 'parentExecutionId',
    note: '每个父节点下至多一个未撤回子节点',
  },
  {
    name: 'taskOfSession',
    label: '评审任务来自评审会',
    from: 'Task',
    to: 'ReviewSession',
    cardinality: 'MANY_TO_ONE',
    required: true,
    note: '任务的来源对象',
  },
  {
    name: 'materialOfItem',
    label: '研发管理材料归评审项',
    from: 'ManagementMaterial',
    to: 'ReviewItem',
    cardinality: 'MANY_TO_ONE',
    required: false,
    note: '意见汇总、签字件；月报通报归月报检查',
  },
];
