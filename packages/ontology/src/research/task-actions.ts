/**
 * 任务的执行（DOC-02 §8.2）：调整元任务，完成与撤回元任务，标记与撤回任务项的完成；
 * 由 actions.ts 并入项目集与任务的动作。
 */
import type { ActionDef } from '../kernel.ts';
import { at, block, listOf, p, ref, str, type Facts } from '../define.ts';

const APP = 'packages/application/src';

export const taskExecutionActions: ActionDef<Facts>[] = [
  {
    name: 'editMetaTasks',
    label: '调整元任务',
    on: 'MetaTask',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      taskId: p('任务', ref('Task'), true, 'BIZ_ADMIN'),
      metaTasks: p('元任务的增、删、改与次序', listOf(ref('MetaTask')), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('notCompleted', '改动与删除的元任务还没有完成记录（必要性随时可改）', 'IMPLEMENTED'),
      block('notRequired', '删除的元任务不是必要的', 'IMPLEMENTED'),
      block('phaseGiven', '评审与检查的元任务都在准备、实施、确认之一', 'IMPLEMENTED'),
      block('notStructural', '研发管理与环节没有元任务', 'IMPLEMENTED'),
    ],
    effects: [
      '该任务的元任务更新；可以照模板增加，也可以临时新增；任务开始后也可以',
      '通知的实际范围在这里设定',
    ],
    audit: '记录操作人、时间与前后内容',
    implementedBy: [
      at(`${APP}/task-progress.ts`, 'addMetaTask'),
      at(`${APP}/task-progress.ts`, 'updateMetaTask'),
      at(`${APP}/task-progress.ts`, 'deleteMetaTask'),
    ],
  },
  {
    name: 'completeMetaTask',
    label: '完成元任务',
    on: 'MetaTask',
    actor: ['BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT'],
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      metaTaskId: p('元任务', ref('MetaTask'), true, 'SYSTEM'),
      projectId: p(
        '项目',
        ref('Project'),
        false,
        ['BIZ_ADMIN', 'PROJECT_MEMBER'],
        '按项目办的必填',
      ),
      note: p('说明', str, false, ['BIZ_ADMIN', 'PROJECT_MEMBER']),
    },
    preconditions: [
      block(
        'isActor',
        '本人是执行人员（项目人员只办本人所在项目），或由业务管理员代为完成',
        'IMPLEMENTED',
      ),
      block('predecessorsStarted', '业务管理员的：前置任务都已开始', 'IMPLEMENTED'),
      block(
        'predecessorsDoneForProject',
        '项目人员的：任务已经开始，项目没有移出、没有完成，本项目的前置任务都已完成',
        'IMPLEMENTED',
      ),
      block(
        'noteGiven',
        '「提供资料后完成」须填写说明（发布清单与按清单提交的除外）',
        'IMPLEMENTED',
      ),
      block('listPublishable', '发布材料清单的：清单至少有一个条目，没有停用的材料', 'IMPLEMENTED'),
      block(
        'submittedByList',
        '按材料清单提交的：清单已发布，提交方为项目人员的必需材料本项目都已提交',
        'IMPLEMENTED',
      ),
      block('notByReview', '专家与系统的元任务在评审中完成', 'IMPLEMENTED'),
    ],
    effects: [
      '元任务已完成（项目人员的按项目记），按元任务的通知发站内通知',
      '发布材料清单的，任务的材料清单随之发布',
      '任务尚未开始的，随之开始；新变得可以办理的元任务按「开始时」发通知',
      '评审任务里选择评审模型、选择专家、确认评分模型、录入客观数据、评审打分（按项目）、出分与意见汇总由评审的事实推出，不另外记，不能撤回',
      '通知专家时发给评审分派的专家；评审开评，评审任务随之开始',
    ],
    audit: '记录完成人、时间、项目与说明',
    implementedBy: [
      at(`${APP}/task-progress.ts`, 'completeMetaTask'),
      at('packages/domain/src/materials/material-lists.ts', 'assertSubmittedByList'),
      at(`${APP}/task-reviews.ts`, 'loadReviewFacts'),
      at(`${APP}/task-reviews.ts`, 'markReviewTaskStarted'),
    ],
  },
  {
    name: 'undoMetaTask',
    label: '撤回元任务的完成',
    on: 'MetaTask',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      metaTaskId: p('元任务', ref('MetaTask'), true, 'BIZ_ADMIN'),
      projectId: p('项目', ref('Project'), false, 'BIZ_ADMIN', '按项目办的必填'),
      reason: p('原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('hasCompletion', '有这项完成记录', 'IMPLEMENTED'),
      block('itemNotCompleted', '项目人员的：本项目的任务项没有标记完成', 'IMPLEMENTED'),
    ],
    effects: [
      '完成记录删除；任务没有任何记录、后续任务也没开始的，回到未开始',
      '撤回的是发布材料清单的，清单回到编辑中',
    ],
    audit: '记录操作人、时间、原因与撤回的记录',
    implementedBy: [at(`${APP}/task-progress.ts`, 'undoMetaTask')],
  },
  {
    name: 'completeTaskItem',
    label: '标记任务项完成',
    on: 'TaskItem',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      taskId: p('任务', ref('Task'), true, 'BIZ_ADMIN'),
      projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('inScope', '项目在任务里，没有移出、没有完成', 'IMPLEMENTED'),
      block(
        'predecessorsDoneForProject',
        '本项目的前置任务都已完成，前置任务都已开始',
        'IMPLEMENTED',
      ),
    ],
    effects: ['任务项已完成；全部任务项完成，任务即完成', '任务尚未开始的，随之开始'],
    audit: '记录完成人、时间与项目',
    implementedBy: [at(`${APP}/task-progress.ts`, 'completeTaskItem')],
  },
  {
    name: 'undoTaskItem',
    label: '撤回任务项的完成',
    on: 'TaskItem',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      taskId: p('任务', ref('Task'), true, 'BIZ_ADMIN'),
      projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
      reason: p('原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('isCompleted', '任务项已经完成', 'IMPLEMENTED'),
      block('successorsNotStarted', '后续任务在本项目还没有进展', 'IMPLEMENTED'),
    ],
    effects: ['任务项回到进行中'],
    audit: '记录操作人、时间、项目与原因',
    implementedBy: [at(`${APP}/task-progress.ts`, 'undoTaskItem')],
  },
];
