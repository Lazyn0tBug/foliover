/**
 * 组织安排与通知（DOC-02 §8.2）：评审时组织安排即评审会；由 actions.ts 并入项目集与任务的动作。
 */
import type { ActionDef } from '../kernel.ts';
import { at, block, p, ref, type Facts } from '../define.ts';

const APP = 'packages/application/src';

export const arrangementActions: ActionDef<Facts>[] = [
  {
    name: 'arrange',
    label: '安排',
    on: 'Arrangement',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'PARTIAL',
    params: {
      taskId: p('任务', ref('Task'), true, 'BIZ_ADMIN'),
      arrangement: p('组织安排的各属性', ref('Arrangement'), true, 'BIZ_ADMIN'),
    },
    preconditions: [block('projectsInScope', '参与的项目在该任务的范围内', 'PARTIAL')],
    effects: [
      '组织安排；评审时为评审会，参与的项目各一条日程',
      '安排在通知发出后调整的，通知须重发',
    ],
    audit: '记录操作人、时间与安排',
    implementedBy: [
      at(`${APP}/task-reviews.ts`, 'createReviewsForTasks'),
      at(`${APP}/review-sessions.ts`, 'createReviewSession'),
      at(`${APP}/review-sessions.ts`, 'updateReviewSession'),
    ],
  },
  {
    name: 'sendNotice',
    label: '发出通知',
    on: 'Notification',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'PARTIAL',
    params: { arrangementId: p('组织安排', ref('Arrangement'), true, 'BIZ_ADMIN') },
    preconditions: [block('hasProjects', '安排中已有项目', 'IMPLEMENTED')],
    effects: [
      '给相关人员的站内通知；评审会的通知发给日程里项目的人员与分派到这些项目的专家',
      '通知须重发清除',
    ],
    audit: '记录发出人、时间与收件人',
    implementedBy: [at(`${APP}/review-sessions-view.ts`, 'sendSessionNotice')],
  },
];
