/**
 * 任务与元任务的对象与关系（DOC-02 §4.2）：任务模板、任务、任务项、确认任务与确认项、
 * 元任务模板、元任务、组织安排、确认登记。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, shape, str, time } from '../define.ts';
import { CommonFlow, MetaTask, MetaTaskTemplate } from './meta-tasks.ts';

const TASK_KINDS = [
  'MANAGEMENT',
  'STAGE',
  'GENERAL',
  'REVIEW',
  'CHECK',
  'CONFIRM',
  'CAPABILITY_INTAKE',
] as const;

export const TaskTemplate: ObjectDef = {
  name: 'TaskTemplate',
  label: '任务模板',
  description: '一种任务的预设，例如「立项」「初验评审」；按上下级组成研发管理的任务层次',
  docRef: 'DOC-02 §4.2',
  implStatus: 'IMPLEMENTED',
  implNote:
    '评审种类即评审类的任务模板；实现以编码为标识，上级、结束点、前置任务与预设元任务都存编码。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    taskKind: p('任务种类', oneOf(...TASK_KINDS), true, 'BIZ_ADMIN'),
    parentId: p('上级', ref('TaskTemplate'), false, 'BIZ_ADMIN', '研发管理为空'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN', '次序相同的同时进行；只提示，不拦截'),
    isRequired: p(
      '必要',
      bool,
      true,
      'BIZ_ADMIN',
      '研发管理与五个环节默认必要；复制出的任务要先改为不必要才能废弃',
    ),
    predecessorIds: p(
      '前置任务',
      listOf(ref('TaskTemplate')),
      false,
      'BIZ_ADMIN',
      '这些任务没有完成，本任务不能开始；研发管理与环节没有',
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
      '确认任务登记可选的结果，如「已立项、未立项」',
    ),
    exitTaskIds: p(
      '结束点',
      listOf(ref('TaskTemplate')),
      false,
      'BIZ_ADMIN',
      '环节以这些下级任务都完成为结束',
    ),
    defaultReviewModelId: p('默认评审模型', ref('ReviewModel'), false, 'BIZ_ADMIN', '评审用'),
    defaultRubricId: p('默认评分模型', ref('RubricModel'), false, 'BIZ_ADMIN', '评审用'),
    defaultMaterialSetId: p(
      '默认材料集',
      ref('MaterialSet'),
      false,
      'BIZ_ADMIN',
      '创建项目集时按它复制出任务的材料清单；研发管理与环节没有',
    ),
    usesCommonFlow: p(
      '沿用通用流程',
      bool,
      true,
      'BIZ_ADMIN',
      '评审用；默认沿用评审通用流程，通用流程改了随之改变',
    ),
    presetMetaTasks: p(
      '预设元任务',
      shape('元任务模板、所在段与次序的列表'),
      false,
      'BIZ_ADMIN',
      '不沿用通用流程时；评审与检查分准备、实施、确认三段',
    ),
    isActive: p('启用', bool, true, 'BIZ_ADMIN', '停用的模板不再复制给新的项目集'),
  },
};

export const Task: ObjectDef = {
  name: 'Task',
  label: '任务',
  description: '一个项目集里的一项工作，面向全部项目组织；研发管理、环节与环节下的业务都是任务',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PARTIAL',
  implNote:
    '任务树的复制、增加、修改与废弃已实现，开始与状态由元任务与任务项的完成推出；实现记下模板编码。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'SYSTEM', '创建项目集或增加任务时写入'),
    taskTemplateId: p('任务模板', ref('TaskTemplate'), true, 'SYSTEM', '复制来源'),
    parentId: p('上级任务', ref('Task'), false, 'SYSTEM', '研发管理为空'),
    name: p('名称', str, true, 'BIZ_ADMIN', '复制自模板，可改'),
    taskKind: p('任务种类', oneOf(...TASK_KINDS), true, 'SYSTEM', '复制自模板'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN', '复制自模板，可改；只提示，不拦截'),
    isRequired: p('必要', bool, true, 'BIZ_ADMIN', '复制自模板，可改；必要的任务不能废弃'),
    predecessorIds: p(
      '前置任务',
      listOf(ref('Task')),
      false,
      'BIZ_ADMIN',
      '复制时按模板换成本项目集里的任务；开始前可改',
    ),
    exitTaskIds: p(
      '结束点',
      listOf(ref('Task')),
      false,
      'SYSTEM',
      '环节用；复制时按模板换成本项目集里的任务',
    ),
    reviewModelId: p(
      '评审模型',
      ref('ReviewModel'),
      false,
      'BIZ_ADMIN',
      '评审用；复制自模板，可改',
    ),
    rubricId: p('评分模型', ref('RubricModel'), false, 'BIZ_ADMIN', '评审用；复制自模板，可改'),
    startedAt: p(
      '开始时间',
      time,
      false,
      'SYSTEM',
      '第一项元任务完成或第一个任务项标记完成时；开始后不能改前置任务、不能废弃',
    ),
    status: p('状态', oneOf('WAITING', 'READY', 'IN_PROGRESS', 'DONE'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'taskStatus',
      label: '任务状态',
      property: 'status',
      states: [
        { code: 'WAITING', label: '未开始' },
        { code: 'READY', label: '可开始' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'DONE', label: '已完成' },
      ],
      initial: 'WAITING',
      transitions: [
        { from: 'WAITING', to: 'READY', by: '前置任务都已开始' },
        { from: 'READY', to: 'IN_PROGRESS', by: '第一项元任务完成或第一个任务项标记完成' },
        { from: 'IN_PROGRESS', to: 'DONE', by: '范围内的任务项都已完成（移出的不计）' },
      ],
    },
  ],
};

export const TaskItem: ObjectDef = {
  name: 'TaskItem',
  label: '任务项',
  description:
    '一个项目在一个任务中的那一份：研发管理与环节以外的每个任务都有；项目人员只办本项目的那一份，结果落在它上面',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PARTIAL',
  implNote:
    '范围、标记完成、撤回、移出与放回已实现，以任务与项目为标识；评审项等细化随各自的任务实施。',
  properties: {
    taskId: p('任务', ref('Task'), true, 'SYSTEM'),
    projectId: p(
      '项目',
      ref('Project'),
      true,
      'SYSTEM',
      '新建任务时加入项目集的全部项目；新项目加入还没有完成的任务',
    ),
    addedAt: p('加入时间', time, true, 'SYSTEM'),
    completedAt: p('完成时间', time, false, 'SYSTEM', '业务管理员标记完成'),
    completedBy: p('完成人', ref('Person'), false, 'SYSTEM'),
    removedAt: p('移出时间', time, false, 'SYSTEM', '移出的不计入任务的完成数；可以放回'),
    removedReason: p('移出原因', str, false, 'BIZ_ADMIN', '例如立项未通过'),
    status: p(
      '状态',
      oneOf('WAITING', 'READY', 'IN_PROGRESS', 'DONE', 'REMOVED'),
      true,
      'DERIVED',
      '前置任务按同一个项目判断',
    ),
  },
  states: [
    {
      name: 'taskItemStatus',
      label: '任务项状态',
      property: 'status',
      states: [
        { code: 'WAITING', label: '未开始' },
        { code: 'READY', label: '可开始' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'DONE', label: '已完成' },
        { code: 'REMOVED', label: '已移出' },
      ],
      initial: 'WAITING',
      transitions: [
        { from: 'WAITING', to: 'READY', by: '本项目的前置任务都已完成' },
        { from: 'READY', to: 'IN_PROGRESS', by: '任务开始或本项目有元任务完成' },
        { from: 'IN_PROGRESS', to: 'DONE', by: '业务管理员标记完成' },
        { from: 'DONE', to: 'IN_PROGRESS', by: '撤回完成' },
        { from: 'IN_PROGRESS', to: 'REMOVED', by: '移出' },
        { from: 'REMOVED', to: 'IN_PROGRESS', by: '放回' },
      ],
    },
  ],
};

export const ConfirmTask: ObjectDef = {
  name: 'ConfirmTask',
  label: '确认任务',
  description: '细化任务：以登记结果为结论的任务，例如立项确认、收入稽核',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PLANNED',
  specializes: 'Task',
  properties: {
    confirmOptions: p('登记项', listOf(str), true, 'BIZ_ADMIN', '复制自模板，可改'),
  },
};

export const ConfirmItem: ObjectDef = {
  name: 'ConfirmItem',
  label: '确认项',
  description: '细化任务项：项目在确认任务中的那一份，例如某项目的立项确认',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PLANNED',
  specializes: 'TaskItem',
  properties: {
    status: p('状态', oneOf('PENDING', 'REGISTERED'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'confirmItemStatus',
      label: '确认项状态',
      property: 'status',
      states: [
        { code: 'PENDING', label: '待登记' },
        { code: 'REGISTERED', label: '已登记' },
      ],
      initial: 'PENDING',
      transitions: [{ from: 'PENDING', to: 'REGISTERED', by: '登记确认结果' }],
    },
  ],
};

export const Arrangement: ObjectDef = {
  name: 'Arrangement',
  label: '组织安排',
  description: '任务的一次安排：时间、地点或线上方式、参与人员；可分批、可调整',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskId: p('任务', ref('Task'), true, 'BIZ_ADMIN'),
    title: p('名称', str, true, 'BIZ_ADMIN'),
    projectIds: p('参与的项目', listOf(ref('Project')), false, 'BIZ_ADMIN', '可分批确定'),
    scheduledAt: p('时间', time, false, 'BIZ_ADMIN'),
    mode: p('方式', oneOf('OFFLINE', 'ONLINE'), false, 'BIZ_ADMIN'),
    location: p('地点', str, false, 'BIZ_ADMIN', '线上时为会议方式'),
    participantIds: p('参与人员', listOf(ref('Person')), false, 'BIZ_ADMIN'),
    noticeSentAt: p('通知发出时间', time, false, 'SYSTEM'),
    noticeStale: p('通知须重发', bool, true, 'DERIVED', '通知发出后安排又有调整'),
    status: p('状态', oneOf('PLANNING', 'IN_PROGRESS', 'CLOSED'), true, 'BIZ_ADMIN'),
  },
  states: [
    {
      name: 'arrangementStatus',
      label: '组织安排状态',
      property: 'status',
      states: [
        { code: 'PLANNING', label: '安排中' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'CLOSED', label: '已关闭' },
      ],
      initial: 'PLANNING',
      transitions: [
        { from: 'PLANNING', to: 'IN_PROGRESS', by: '开始进行' },
        { from: 'IN_PROGRESS', to: 'CLOSED', by: '关闭' },
      ],
    },
  ],
};

export const Confirmation: ObjectDef = {
  name: 'Confirmation',
  label: '确认登记',
  description:
    '确认登记的结果，例如已立项、稽核结论、评审确认、研发中止、月报通报；只增不改，更正时新增一条',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PARTIAL',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    targetType: p(
      '登记对象类型',
      oneOf('TASK_ITEM', 'CHECK_ROUND', 'REVIEW_ROUND', 'PROJECT'),
      true,
      'SYSTEM',
    ),
    targetId: p('登记对象', str, true, 'SYSTEM'),
    result: p('结果', str, true, 'BIZ_ADMIN', '取登记项的值'),
    basis: p(
      '确认依据',
      oneOf('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED'),
      false,
      'SYSTEM',
      '评审确认按评审规则的确认依据记下',
    ),
    materialIds: p('依据资料', listOf(ref('Material')), false, 'BIZ_ADMIN'),
    note: p('说明', str, false, 'BIZ_ADMIN'),
    supersedesId: p('更正的上一条', ref('Confirmation'), false, 'BIZ_ADMIN', '更正时填写'),
    registeredBy: p('登记人', ref('Person'), true, 'SYSTEM'),
    registeredAt: p('登记时间', time, true, 'SYSTEM'),
    status: p('状态', oneOf('VALID', 'SUPERSEDED'), true, 'DERIVED', '被后一条更正即为已更正'),
  },
  states: [
    {
      name: 'confirmationStatus',
      label: '确认登记状态',
      property: 'status',
      states: [
        { code: 'VALID', label: '有效' },
        { code: 'SUPERSEDED', label: '已更正' },
      ],
      initial: 'VALID',
      transitions: [{ from: 'VALID', to: 'SUPERSEDED', by: '被后一条登记更正' }],
    },
  ],
};

export const tasksObjects: ObjectDef[] = [
  TaskTemplate,
  Task,
  TaskItem,
  ConfirmTask,
  ConfirmItem,
  MetaTaskTemplate,
  CommonFlow,
  MetaTask,
  Arrangement,
  Confirmation,
];

export { tasksRelations } from './relations.ts';
