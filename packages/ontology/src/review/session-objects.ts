/**
 * 评审会与日程的对象与关系（DOC-02 §4.3），由 objects.ts 并入评审的对象。
 * 属性与本体设计的属性表一一对应，由一致性检查第 29 条核对。
 */
import type { ObjectDef, RelationDef } from '../kernel.ts';
import { bool, int, oneOf, p, ref, str, time } from '../define.ts';

export const ReviewSession: ObjectDef = {
  name: 'ReviewSession',
  label: '评审会',
  description:
    '细化组织安排：评审的一场会议或一次组织，只登记线下已安排好的；一个评审可以有多场，再评另记一场',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  implNote:
    '参与的项目由日程给出；状态由日程推出，不手动关闭；参与人员为日程里项目的人员与分派到这些项目的专家。',
  specializes: 'Arrangement',
  properties: {
    seq: p('序号', int, true, 'SYSTEM', '一个评审内的第几场；名称默认「第 N 场」'),
    expertsReady: p(
      '专家已就绪',
      bool,
      true,
      'DERIVED',
      '日程里的项目都已分派专家；专家由评审分派推出，选择专家是评审会的前置任务',
    ),
  },
};

export const ReviewScheduleItem: ObjectDef = {
  name: 'ReviewScheduleItem',
  label: '日程',
  description:
    '一个评审项在一场评审会里的安排：计划时间，开评后记下那一轮；取消只做标记，用于计划与实际对照',
  docRef: 'DOC-02 §4.3',
  implStatus: 'IMPLEMENTED',
  properties: {
    id: p('标识', str, true, 'SYSTEM'),
    sessionId: p('评审会', ref('ReviewSession'), true, 'BIZ_ADMIN'),
    reviewItemId: p('评审项', ref('ReviewItem'), true, 'BIZ_ADMIN', '属于同一个评审'),
    plannedAt: p('计划时间', time, false, 'BIZ_ADMIN', '可以与评审会的时间不同'),
    roundId: p('评审轮次', ref('ReviewRound'), false, 'SYSTEM', '在这一场开评的那一轮'),
    startedAt: p('实际开评时间', time, false, 'SYSTEM'),
    cancelReason: p('取消原因', str, false, 'BIZ_ADMIN', '只有还没开评的日程能取消'),
    status: p('状态', oneOf('SCHEDULED', 'IN_PROGRESS', 'DONE', 'CANCELLED'), true, 'DERIVED'),
  },
  states: [
    {
      name: 'scheduleItemStatus',
      label: '日程状态',
      property: 'status',
      states: [
        { code: 'SCHEDULED', label: '已安排' },
        { code: 'IN_PROGRESS', label: '进行中' },
        { code: 'DONE', label: '已完成' },
        { code: 'CANCELLED', label: '已取消' },
      ],
      initial: 'SCHEDULED',
      transitions: [
        { from: 'SCHEDULED', to: 'IN_PROGRESS', by: '开评' },
        { from: 'IN_PROGRESS', to: 'DONE', by: '出分（不等评审确认；作废照旧）' },
        { from: 'SCHEDULED', to: 'CANCELLED', by: '取消日程，或项目登记研发中止' },
      ],
    },
  ],
};

export const sessionRelations: RelationDef[] = [
  {
    name: 'scheduleItemSession',
    label: '日程的评审会',
    from: 'ReviewScheduleItem',
    to: 'ReviewSession',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'sessionId',
  },
  {
    name: 'scheduleItemReviewItem',
    label: '日程的评审项',
    from: 'ReviewScheduleItem',
    to: 'ReviewItem',
    cardinality: 'MANY_TO_ONE',
    required: true,
    viaProperty: 'reviewItemId',
  },
  {
    name: 'scheduleItemRound',
    label: '日程的评审轮次',
    from: 'ReviewScheduleItem',
    to: 'ReviewRound',
    cardinality: 'ONE_TO_ONE',
    required: false,
    viaProperty: 'roundId',
  },
];
