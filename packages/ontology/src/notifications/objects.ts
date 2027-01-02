/**
 * 通知的对象、关系与推出值（DOC-02 §4.7、§7.1）。属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { LogicDef, ObjectDef, RelationDef } from '../kernel.ts';
import { int, oneOf, p, ref, str, time } from '../define.ts';

export const Notification: ObjectDef = {
  name: 'Notification',
  label: '通知',
  description: '发给相关人员的站内通知，例如组织安排、材料要求发布、待办的元任务、评审结论可查看',
  docRef: 'DOC-02 §4.7',
  implStatus: 'PARTIAL',
  implNote: '站内通知的种类待补齐。',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    recipientAccountId: p('收件账号', ref('Account'), true, 'SYSTEM'),
    kind: p('种类', oneOf('ARRANGEMENT', 'MATERIAL_LIST', 'TASK', 'RESULT'), true, 'SYSTEM'),
    sourceRef: p('来源对象', str, true, 'SYSTEM'),
    eventId: p('事务事实', int, false, 'SYSTEM', '挂靠触发本通知的同源事务事实'),
    createdAt: p('发出时间', time, true, 'SYSTEM'),
    readAt: p('已读时间', time, false, 'SYSTEM'),
  },
};

export const notificationObjects: ObjectDef[] = [Notification];

export const notificationRelations: RelationDef[] = [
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

export const notificationLogic: LogicDef[] = [
  {
    name: 'schedule',
    label: '日程',
    kind: 'DERIVED',
    on: ['Arrangement', 'MetaTask', 'ReviewAssignment'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PLANNED',
    rule: '与本人有关的组织安排、待办的元任务与评审分派；不单独保存。',
  },
];
