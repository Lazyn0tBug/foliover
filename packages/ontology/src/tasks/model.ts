/**
 * 任务、分派与通知（DOC-00 §3.13~3.15）：任务是通用的分派单位，只认识项目与承办人；
 * 通知只发站内通知，界面上做不拦截的提示。
 */
import type { ActionDef, LogicDef, ObjectDef, RelationDef } from '../kernel.ts';
import { int, oneOf, p, ref, str, time } from '../define.ts';

export const Task: ObjectDef = {
  name: 'Task',
  label: '任务',
  description: '一位承办人 + 分派给他的若干项目；评审任务的来源是评审会。不设期限。',
  docRef: 'DOC-00 §3.13',
  implStatus: 'IMPLEMENTED',
  implNote: '来源现行为「评审」（即评审会）；完成规则改为按本场出分或撤回待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    taskType: p('任务类型', oneOf('REVIEW'), true, 'SYSTEM', '可扩展'),
    title: p('名称', str, true, 'SYSTEM'),
    assigneeId: p('承办人', ref('Person'), true, 'BIZ_ADMIN'),
    assigneeRole: p('承办身份', oneOf('EXPERT'), true, 'SYSTEM'),
    sourceType: p('来源类型', oneOf('REVIEW_SESSION'), true, 'SYSTEM'),
    sourceId: p('来源对象', str, true, 'SYSTEM', '评审任务指向评审会'),
    status: p('状态', oneOf('OPEN', 'DONE', 'CANCELLED'), true, 'DERIVED', '由任务类型处理器投影'),
    createdBy: p('建立人', ref('Person'), true, 'SYSTEM'),
  },
  states: [
    {
      name: 'taskStatus',
      label: '任务状态',
      property: 'status',
      states: [
        { code: 'OPEN', label: '进行中' },
        { code: 'DONE', label: '已完成' },
        { code: 'CANCELLED', label: '已取消' },
      ],
      initial: 'OPEN',
      transitions: [
        { from: 'OPEN', to: 'DONE', by: '本场评审会里它负责的项目都已出分或撤回' },
        { from: 'OPEN', to: 'CANCELLED', by: '评审会废弃' },
      ],
    },
  ],
};

export const TaskProject: ObjectDef = {
  name: 'TaskProject',
  label: '任务项目',
  description: '任务 × 项目，一个或多个；一个项目需要多位专家时，出现在多位专家各自的任务里。',
  docRef: 'DOC-00 §3.13',
  implStatus: 'IMPLEMENTED',
  properties: {
    taskId: p('任务', ref('Task'), true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM'),
    sortOrder: p('加入顺序', int, true, 'SYSTEM'),
  },
};

export const Notification: ObjectDef = {
  name: 'Notification',
  label: '通知',
  description: '系统发出的站内通知，如评审会安排、评审任务分派；不发邮件、不催办。',
  docRef: 'DOC-00 §3.15',
  implStatus: 'PARTIAL',
  implNote: '站内待办已实施；评审会通知与界面上的不拦截提示待实施。',
  properties: {
    id: p('编号', str, true, 'SYSTEM'),
    recipientAccountId: p('收件账号', ref('Account'), true, 'SYSTEM'),
    kind: p('类别', str, true, 'SYSTEM'),
    sourceRef: p('来源对象', str, true, 'SYSTEM', '如评审会'),
    createdAt: p('发出时间', time, true, 'SYSTEM'),
    readAt: p('已读时间', time, false, 'SYSTEM'),
  },
};

export const taskObjects: ObjectDef[] = [Task, TaskProject, Notification];

export const taskRelations: RelationDef[] = [
  {
    name: 'taskAssignee',
    label: '任务的承办人',
    from: 'Task',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'assigneeId',
    note: '须有专家标记且不命中回避',
  },
  {
    name: 'taskProjectTask',
    label: '任务项目属于任务',
    from: 'TaskProject',
    to: 'Task',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'taskId',
  },
  {
    name: 'taskProjectProject',
    label: '任务项目的项目',
    from: 'TaskProject',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
    note: '须是该评审会的参会项目',
  },
  {
    name: 'notificationRecipient',
    label: '通知的收件账号',
    from: 'Notification',
    to: 'Account',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'recipientAccountId',
  },
];

export const taskLogic: LogicDef[] = [
  {
    name: 'taskStatusProjection',
    label: '任务状态的投影',
    kind: 'DERIVED',
    on: ['Task'],
    docRef: 'DOC-00 §3.13',
    implStatus: 'PARTIAL',
    rule: '评审任务在本场评审会里它负责的项目都已出分或撤回时完成（现行按全部评审项进入终态）。',
    implementedBy: {
      file: 'packages/domain/src/tasks/dispatch.ts',
      exportName: 'projectTaskStatus',
    },
  },
  {
    name: 'taskLockedAfterStart',
    label: '任务开评后锁定',
    kind: 'INVARIANT',
    on: ['Task', 'ReviewExecution'],
    docRef: 'DOC-00 §3.13',
    implStatus: 'IMPLEMENTED',
    rule: '任务内任一项目开评后，任务锁定，不再调整承办人与项目；唯一例外是专家异常更换。',
    implementedBy: { file: 'packages/domain/src/tasks/dispatch.ts', exportName: 'isTaskLocked' },
  },
  {
    name: 'taskIndependentOfReview',
    label: '任务与评审解耦',
    kind: 'INVARIANT',
    on: ['Task'],
    docRef: 'DOC-00 §5.5 第 12 条',
    implStatus: 'IMPLEMENTED',
    rule: '任务与分派不引用评分表、分数、分支链表，评审细节通过任务类型处理器接入（一致性检查守卫）。',
  },
];

export interface DispatchContext {
  everyProjectCovered: boolean;
  avoidanceClear: boolean;
  withinPerExpertLimit: boolean;
}

export const confirmDispatch: ActionDef<DispatchContext> = {
  name: 'confirmDispatch',
  concept: 'Dispatch',
  label: '分派专家（确认分派预案）',
  on: 'Task',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.14',
  implStatus: 'IMPLEMENTED',
  params: {
    sessionId: p('评审会', ref('ReviewSession'), true, 'BIZ_ADMIN'),
    expertsPerProject: p('每个项目需要的专家人数', int, true, 'BIZ_ADMIN'),
    maxProjectsPerExpert: p('每位专家最多承担的项目数', int, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'avoidanceClear',
      level: 'BLOCK',
      label: '确认时再次校验，不命中回避',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.avoidanceClear,
    },
    {
      id: 'withinLimit',
      level: 'BLOCK',
      label: '不超过每位专家的项目上限',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.withinPerExpertLimit,
    },
    {
      id: 'allCovered',
      level: 'WARN',
      label: '每个项目都分到了所需人数（未能分派的项目列出）',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.everyProjectCovered,
    },
  ],
  effects: [
    '同一承办人分到的项目合成一个任务',
    '已锁定的任务不变，其项目计入每人上限',
    '给承办人发站内通知',
  ],
  audit: '记录分派人、时间、评审会、分派参数与生成的任务',
  implementedBy: [
    { file: 'packages/domain/src/tasks/dispatch.ts', exportName: 'planDispatch' },
    { file: 'packages/application/src/dispatch.ts', exportName: 'confirmDispatch' },
  ],
};

export interface SendSessionNoticeContext {
  sessionHasProjects: boolean;
}

export const sendSessionNotice: ActionDef<SendSessionNoticeContext> = {
  name: 'sendSessionNotice',
  label: '发评审会通知',
  on: 'Notification',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.15',
  implStatus: 'PLANNED',
  params: { sessionId: p('评审会', ref('ReviewSession'), true, 'BIZ_ADMIN') },
  preconditions: [
    {
      id: 'hasProjects',
      level: 'WARN',
      label: '评审会已有参会项目',
      implStatus: 'PLANNED',
      holds: (c) => c.sessionHasProjects,
    },
  ],
  effects: ['给本场的专家与项目负责人发站内通知', '记下通知发出时间，开评时不再提示'],
  audit: '记录发出人、时间与收件账号',
};

export const taskActions = [confirmDispatch, sendSessionNotice] as ActionDef<unknown>[];
