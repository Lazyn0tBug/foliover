/**
 * 任务与元任务的对象与关系（DOC-02 §4.2）：任务模板、任务、任务项、确认任务与确认项、
 * 元任务模板、元任务、组织安排、确认登记。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, listOf, oneOf, p, ref, shape, str, time } from '../define.ts';

const TASK_KINDS = [
  'MANAGEMENT',
  'STAGE',
  'GENERAL',
  'REVIEW',
  'CHECK',
  'CONFIRM',
  'CAPABILITY_INTAKE',
] as const;
const ACTORS = ['BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT', 'SYSTEM'] as const;
const PHASES = ['PREPARE', 'EXECUTE', 'CONFIRM'] as const;

export const TaskTemplate: ObjectDef = {
  name: 'TaskTemplate',
  label: '任务模板',
  description: '一种任务的预设，例如「立项」「初验评审」；按上下级组成研发管理的任务层次',
  docRef: 'DOC-02 §4.2',
  implStatus: 'IMPLEMENTED',
  implNote: '评审种类即评审类的任务模板；实现以编码为标识，上级、结束点与预设元任务都存编码。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    taskKind: p('任务种类', oneOf(...TASK_KINDS), true, 'BIZ_ADMIN'),
    parentId: p('上级', ref('TaskTemplate'), false, 'BIZ_ADMIN', '研发管理为空'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN', '次序相同的同时进行；只提示，不拦截'),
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
    allowLateJoin: p(
      '进行中可加入项目',
      bool,
      true,
      'BIZ_ADMIN',
      '评审用；评审进行中能否再加入项目，一般只给立项评审',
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
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    projectSetId: p('项目集', ref('ProjectSet'), true, 'SYSTEM', '创建项目集或增加任务时写入'),
    taskTemplateId: p('任务模板', ref('TaskTemplate'), true, 'SYSTEM', '复制来源'),
    parentId: p('上级任务', ref('Task'), false, 'SYSTEM', '研发管理为空'),
    name: p('名称', str, true, 'BIZ_ADMIN', '复制自模板，可改'),
    taskKind: p('任务种类', oneOf(...TASK_KINDS), true, 'SYSTEM', '复制自模板'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN', '复制自模板，可改'),
    startedAt: p('开始时间', time, false, 'SYSTEM', '任务被操作即开始；开始后元任务不再改变'),
    status: p('状态', oneOf('ORGANIZING', 'IN_PROGRESS', 'COMPLETED'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'taskStatus',
      label: '任务状态',
      property: 'status',
      states: [
        { code: 'ORGANIZING', label: '组织中' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'COMPLETED', label: '已完成' },
      ],
      initial: 'ORGANIZING',
      transitions: [
        { from: 'ORGANIZING', to: 'IN_PROGRESS', by: '任务被操作' },
        { from: 'IN_PROGRESS', to: 'COMPLETED', by: '范围内每个任务项都有了结论并完成确认' },
      ],
    },
  ],
};

export const TaskItem: ObjectDef = {
  name: 'TaskItem',
  label: '任务项',
  description: '抽象对象：一个项目在一个任务中的那一份，结果落在它上面',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PLANNED',
  abstract: true,
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskId: p('任务', ref('Task'), true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN', '确定范围时加入'),
    addedAt: p('加入时间', time, true, 'SYSTEM'),
  },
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

export const MetaTaskTemplate: ObjectDef = {
  name: 'MetaTaskTemplate',
  label: '元任务模板',
  description: '定义好的一项工作，例如立项通知、会议室准备、选择专家、评审签字',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PARTIAL',
  implNote:
    '维护与预设（业务模型附录 B）已实现，以编码为标识；适用条件、完成方式与通知先作记录，按此判断与发通知随任务实施。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    code: p('编码', str, true, 'BIZ_ADMIN', '唯一'),
    name: p('名称', str, true, 'BIZ_ADMIN'),
    actor: p('执行人员', oneOf(...ACTORS), true, 'BIZ_ADMIN'),
    provides: p('提供的资料', listOf(str), false, 'BIZ_ADMIN', '业务管理员可以代为提供'),
    cites: p('引用的资料', listOf(str), false, 'BIZ_ADMIN', '前面已经提供的资料'),
    condition: p(
      '适用条件',
      oneOf('FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE'),
      false,
      'BIZ_ADMIN',
      '评审时按所选的评审模型与评分模型判断；为空即总是适用',
    ),
    completionMode: p('完成方式', oneOf('PROVIDED', 'CONFIRMED', 'SYSTEM'), true, 'BIZ_ADMIN'),
    notifyRoles: p(
      '通知对象',
      listOf(oneOf('BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT')),
      false,
      'BIZ_ADMIN',
      '执行人员自己总能看到待办',
    ),
    notifyAt: p('通知时机', oneOf('START', 'DONE'), false, 'BIZ_ADMIN', '有通知对象时必填'),
    note: p('说明', str, false, 'BIZ_ADMIN', '完成条件与通知的补充'),
    isActive: p('启用', bool, true, 'BIZ_ADMIN', '修改与停用只影响之后新建的任务'),
  },
};

export const CommonFlow: ObjectDef = {
  name: 'CommonFlow',
  label: '通用流程',
  description: '一类任务共用的预设元任务；目前为评审通用流程，评审模板默认沿用',
  docRef: 'DOC-02 §4.2',
  implStatus: 'IMPLEMENTED',
  implNote: '以任务种类为标识，随迁移写入，只能修改。',
  properties: {
    taskKind: p('任务种类', oneOf('REVIEW'), true, 'SYSTEM'),
    presetMetaTasks: p(
      '预设元任务',
      shape('元任务模板、所在段与次序的列表'),
      true,
      'BIZ_ADMIN',
      '分准备、实施、确认三段',
    ),
  },
};

export const MetaTask: ObjectDef = {
  name: 'MetaTask',
  label: '元任务',
  description: '任务中的一项工作，复制自元任务模板；任务开始后不再改变',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskId: p('任务', ref('Task'), true, 'SYSTEM'),
    metaTaskTemplateId: p(
      '元任务模板',
      ref('MetaTaskTemplate'),
      false,
      'SYSTEM',
      '复制来源；临时新增的为空',
    ),
    phase: p('段', oneOf(...PHASES), false, 'BIZ_ADMIN', '评审与检查必填'),
    sortOrder: p('次序', int, true, 'BIZ_ADMIN'),
    name: p('名称', str, true, 'BIZ_ADMIN', '复制自模板，可改'),
    actor: p('执行人员', oneOf(...ACTORS), true, 'BIZ_ADMIN', '复制自模板，可改'),
    provides: p('提供的资料', listOf(str), false, 'BIZ_ADMIN', '复制自模板，可改'),
    cites: p('引用的资料', listOf(str), false, 'BIZ_ADMIN', '复制自模板，可改'),
    materialListId: p(
      '材料清单',
      ref('MaterialList'),
      false,
      'BIZ_ADMIN',
      '要求项目人员提交材料时',
    ),
    status: p('状态', oneOf('TODO', 'DONE'), true, 'DERIVED'),
    completedBy: p('完成人', ref('Person'), false, 'SYSTEM'),
    completedAt: p('完成时间', time, false, 'SYSTEM'),
  },
  states: [
    {
      name: 'metaTaskStatus',
      label: '元任务状态',
      property: 'status',
      states: [
        { code: 'TODO', label: '待办' },
        { code: 'DONE', label: '已完成' },
      ],
      initial: 'TODO',
      transitions: [{ from: 'TODO', to: 'DONE', by: '满足完成条件' }],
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
  description: '确认登记的结果，例如已立项、稽核结论、评审确认、月报通报',
  docRef: 'DOC-02 §4.2',
  implStatus: 'PLANNED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    targetType: p('登记对象类型', oneOf('TASK_ITEM', 'CHECK_ROUND'), true, 'SYSTEM'),
    targetId: p('登记对象', str, true, 'SYSTEM'),
    result: p('结果', str, true, 'BIZ_ADMIN', '取登记项的值'),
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

const rel = (
  name: string,
  label: string,
  from: string,
  to: string,
  viaProperty: string,
  required: boolean,
  cardinality: RelationDef['cardinality'] = 'MANY_TO_ONE',
): RelationDef => ({ name, label, from, to, cardinality, required, viaProperty });

export const tasksRelations: RelationDef[] = [
  rel('taskTemplateParent', '任务模板的上级', 'TaskTemplate', 'TaskTemplate', 'parentId', false),
  rel(
    'taskTemplateExitTasks',
    '环节的结束点',
    'TaskTemplate',
    'TaskTemplate',
    'exitTaskIds',
    false,
    'MANY_TO_MANY',
  ),
  rel(
    'taskTemplateReviewModel',
    '任务模板的默认评审模型',
    'TaskTemplate',
    'ReviewModel',
    'defaultReviewModelId',
    false,
  ),
  rel(
    'taskTemplateRubric',
    '任务模板的默认评分模型',
    'TaskTemplate',
    'RubricModel',
    'defaultRubricId',
    false,
  ),
  rel(
    'taskTemplateMaterialSet',
    '任务模板的默认材料集',
    'TaskTemplate',
    'MaterialSet',
    'defaultMaterialSetId',
    false,
  ),
  rel('taskProjectSet', '任务的项目集', 'Task', 'ProjectSet', 'projectSetId', true),
  rel('taskTaskTemplate', '任务的任务模板', 'Task', 'TaskTemplate', 'taskTemplateId', true),
  rel('taskParent', '任务的上级任务', 'Task', 'Task', 'parentId', false),
  rel('taskItemTask', '任务项的任务', 'TaskItem', 'Task', 'taskId', true),
  rel('taskItemProject', '任务项的项目', 'TaskItem', 'Project', 'projectId', true),
  rel('metaTaskTask', '元任务的任务', 'MetaTask', 'Task', 'taskId', true),
  rel(
    'metaTaskTemplate',
    '元任务的元任务模板',
    'MetaTask',
    'MetaTaskTemplate',
    'metaTaskTemplateId',
    false,
  ),
  rel(
    'metaTaskMaterialList',
    '元任务的材料清单',
    'MetaTask',
    'MaterialList',
    'materialListId',
    false,
  ),
  rel('metaTaskCompletedBy', '元任务的完成人', 'MetaTask', 'Person', 'completedBy', false),
  rel('arrangementTask', '组织安排的任务', 'Arrangement', 'Task', 'taskId', true),
  rel(
    'arrangementProject',
    '组织安排的参与的项目',
    'Arrangement',
    'Project',
    'projectIds',
    false,
    'MANY_TO_MANY',
  ),
  rel(
    'arrangementParticipant',
    '组织安排的参与人员',
    'Arrangement',
    'Person',
    'participantIds',
    false,
    'MANY_TO_MANY',
  ),
  rel(
    'confirmationMaterial',
    '确认登记的依据资料',
    'Confirmation',
    'Material',
    'materialIds',
    false,
    'MANY_TO_MANY',
  ),
  rel(
    'confirmationSupersedes',
    '确认登记的更正的上一条',
    'Confirmation',
    'Confirmation',
    'supersedesId',
    false,
  ),
  rel(
    'confirmationRegisteredBy',
    '确认登记的登记人',
    'Confirmation',
    'Person',
    'registeredBy',
    true,
  ),
];
