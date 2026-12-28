/**
 * 评审分派的对象、关系与推出值（DOC-02 §4.3、§7.1）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { LogicDef, ObjectDef, RelationDef } from '../kernel.ts';
import { at, int, oneOf, p, ref, str } from '../define.ts';

export const ReviewAssignment: ObjectDef = {
  name: 'ReviewAssignment',
  label: '评审分派',
  description:
    '分派给一位专家的评审项目：专家组评审中是分配给这位专家的项目，正式评审会中是全部参评项目',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  implNote: '现行代码中称为任务（tasks）。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    sessionId: p('评审会', ref('ReviewSession'), true, 'SYSTEM'),
    title: p('名称', str, true, 'SYSTEM'),
    assigneeId: p('专家', ref('Person'), true, 'BIZ_ADMIN'),
    status: p('状态', oneOf('OPEN', 'DONE', 'CANCELLED'), true, 'DERIVED'),
    createdBy: p('建立人', ref('Person'), true, 'SYSTEM'),
  },
  states: [
    {
      name: 'reviewAssignmentStatus',
      label: '评审分派状态',
      property: 'status',
      states: [
        { code: 'OPEN', label: '待办' },
        { code: 'DONE', label: '已完成' },
        { code: 'CANCELLED', label: '已取消' },
      ],
      initial: 'OPEN',
      transitions: [
        { from: 'OPEN', to: 'DONE', by: '分派的项目在该轮都已提交打分' },
        { from: 'OPEN', to: 'CANCELLED', by: '更换专家' },
      ],
    },
  ],
};

export const ReviewAssignmentProject: ObjectDef = {
  name: 'ReviewAssignmentProject',
  label: '分派项目',
  description: '评审分派包含的一个项目',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  implNote: '现行代码中称为任务项目（task_projects）。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    assignmentId: p('评审分派', ref('ReviewAssignment'), true, 'SYSTEM'),
    projectId: p('项目', ref('Project'), true, 'SYSTEM'),
    sortOrder: p('加入顺序', int, true, 'SYSTEM'),
  },
};

export const assignmentObjects: ObjectDef[] = [ReviewAssignment, ReviewAssignmentProject];

export const assignmentRelations: RelationDef[] = [
  {
    name: 'reviewAssignmentSession',
    label: '评审分派的评审会',
    from: 'ReviewAssignment',
    to: 'ReviewSession',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'sessionId',
  },
  {
    name: 'reviewAssignmentAssignee',
    label: '评审分派的专家',
    from: 'ReviewAssignment',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'assigneeId',
  },
  {
    name: 'reviewAssignmentCreatedBy',
    label: '评审分派的建立人',
    from: 'ReviewAssignment',
    to: 'Person',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'createdBy',
  },
  {
    name: 'assignmentProjectAssignment',
    label: '分派项目的评审分派',
    from: 'ReviewAssignmentProject',
    to: 'ReviewAssignment',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'assignmentId',
  },
  {
    name: 'assignmentProjectProject',
    label: '分派项目的项目',
    from: 'ReviewAssignmentProject',
    to: 'Project',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'projectId',
  },
];

export const assignmentLogic: LogicDef[] = [
  {
    name: 'reviewAssignmentStatus',
    label: '评审分派的状态',
    kind: 'DERIVED',
    on: ['ReviewAssignment', 'ReviewAssignmentProject', 'Score'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'IMPLEMENTED',
    rule: '分派的项目在该轮都已提交打分即已完成；评审会关闭前更换专家即已取消。',
    implementedBy: at('packages/domain/src/review/assignments/dispatch.ts', 'projectTaskStatus'),
  },
];
