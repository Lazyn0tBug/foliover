/**
 * 评审会的日程（DOC-02 §8.3）：把评审项排进一场评审会、取消日程。
 * 评审会本身由「安排」登记，通知由「发出通知」发出（DOC-02 §8.2）。
 */
import type { ActionDef } from '../kernel.ts';
import { at, block, p, ref, str, time, type Facts } from '../define.ts';

const APP = 'packages/application/src';
const DOMAIN = 'packages/domain/src';

export const sessionActions: ActionDef<Facts>[] = [
  {
    name: 'scheduleItem',
    label: '排进日程',
    on: 'ReviewScheduleItem',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      sessionId: p('评审会', ref('ReviewSession'), true, 'BIZ_ADMIN'),
      reviewItemId: p('评审项', ref('ReviewItem'), true, 'BIZ_ADMIN'),
      plannedAt: p('计划时间', time, false, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('sameReview', '评审项属于这一场的评审', 'IMPLEMENTED'),
      block('sessionNotDone', '这一场还没有完成', 'IMPLEMENTED'),
      block('itemOpen', '评审项没有结论，也没有关闭', 'IMPLEMENTED'),
      block('notWaitingElsewhere', '评审项没有别的等待开评的日程', 'IMPLEMENTED'),
      block('notScoring', '评审项没有正在打分的一轮', 'IMPLEMENTED'),
    ],
    effects: [
      '一条日程；同一场里已有等待开评的日程则改它的计划时间',
      '通知已发出的，标出通知须重发',
    ],
    audit: '记录操作人、时间、评审会与评审项',
    implementedBy: [
      at(`${APP}/review-sessions.ts`, 'addSessionItems'),
      at(`${DOMAIN}/review/sessions.ts`, 'assertCanSchedule'),
    ],
  },
  {
    name: 'cancelScheduleItem',
    label: '取消日程',
    on: 'ReviewScheduleItem',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      scheduleItemId: p('日程', ref('ReviewScheduleItem'), true, 'BIZ_ADMIN'),
      reason: p('取消原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('notStarted', '日程还没有开评', 'IMPLEMENTED'),
      block('notCancelled', '日程还没有取消', 'IMPLEMENTED'),
    ],
    effects: [
      '日程标为已取消，保留用于计划与实际对照；评审项可以再排进别的一场',
      '通知已发出的，标出通知须重发',
    ],
    audit: '记录操作人、时间与原因',
    implementedBy: [
      at(`${APP}/review-sessions.ts`, 'cancelSessionItem'),
      at(`${DOMAIN}/review/sessions.ts`, 'planCancelItem'),
    ],
  },
];
