/**
 * 任务与通知的对象与关系（DOC-02 §4.6）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { int, oneOf, p, ref, str, time } from '../define.ts';

export const Task: ObjectDef = {
  name: 'Task',
  label: '任务',
  description:
    '分派给一位专家的评审项目：专家组评审中是分配给这位专家的项目，正式评审会中是全部参评项目',
  docRef: 'DOC-02 §4.6',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskType: p('任务类型', oneOf('REVIEW'), true, 'SYSTEM', '可扩展'),
    title: p('名称', str, true, 'SYSTEM'),
    assigneeId: p('专家', ref('Person'), true, 'BIZ_ADMIN'),
    sourceType: p('来源类型', oneOf('REVIEW_SESSION'), true, 'SYSTEM'),
    sourceId: p('来源对象', str, true, 'SYSTEM', '评审任务指向评审会'),
    status: p('状态', oneOf('OPEN', 'DONE', 'CANCELLED'), true, 'DERIVED'),
    createdBy: p('建立人', ref('Person'), true, 'SYSTEM'),
  },
  states: [
    {
      name: 'taskStatus',
      label: '任务状态',
      property: 'status',
      states: [
        { code: 'OPEN', label: '待办' },
        { code: 'DONE', label: '已完成' },
        { code: 'CANCELLED', label: '已取消' },
      ],
      initial: 'OPEN',
      transitions: [
        { from: 'OPEN', to: 'DONE', by: '任务中的项目在该轮都已提交打分' },
        { from: 'OPEN', to: 'CANCELLED', by: '更换专家' },
      ],
    },
  ],
};

export const TaskProject: ObjectDef = {
  name: 'TaskProject',
  label: '任务项目',
  description: '任务包含的一个项目',
  docRef: 'DOC-02 §4.6',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    taskId: p('任务', ref('Task'), true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM'),
    sortOrder: p('加入顺序', int, true, 'SYSTEM'),
  },
};

export const Notification: ObjectDef = {
  name: 'Notification',
  label: '通知',
  description: '发给相关人员的站内通知，例如组织安排、材料要求发布、评审结论可查看',
  docRef: 'DOC-02 §4.6',
  implStatus: 'PARTIAL',
  implNote: '站内通知的种类待补齐。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    recipientAccountId: p('收件账号', ref('Account'), true, 'SYSTEM'),
    kind: p('种类', oneOf('ARRANGEMENT', 'MATERIAL_LIST', 'TASK', 'RESULT'), true, 'SYSTEM'),
    sourceRef: p('来源对象', str, true, 'SYSTEM'),
    createdAt: p('发出时间', time, true, 'SYSTEM'),
    readAt: p('已读时间', time, false, 'SYSTEM'),
  },
};

export const tasksObjects: ObjectDef[] = [Task, TaskProject, Notification];

export const tasksRelations: RelationDef[] = [
  {
    name: 'taskAssignee',
    label: '任务的专家',
    from: 'Task',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'assigneeId',
  },
  {
    name: 'taskCreatedBy',
    label: '任务的建立人',
    from: 'Task',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'createdBy',
  },
  {
    name: 'taskProjectTask',
    label: '任务项目的任务',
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
  },
  {
    name: 'notificationRecipientAccount',
    label: '通知的收件账号',
    from: 'Notification',
    to: 'Account',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'recipientAccountId',
  },
];
