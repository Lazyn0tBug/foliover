/**
 * 评审的其余动作（DOC-00 §2.2~2.4、§3.6~3.8、§6.3）：建立评审活动、安排评审会、出分、撤回、终止再评。
 * 开评在 start-scoring.ts。
 */
import type { ActionDef } from '../kernel.ts';
import { int, p, ref, str, time } from '../define.ts';

export interface CreateReviewActivityContext {
  activityExistsForSetAndKind: boolean;
  kindActive: boolean;
  rubricChosen: boolean;
}

export const createReviewActivity: ActionDef<CreateReviewActivityContext> = {
  name: 'createReviewActivity',
  label: '建立评审活动',
  on: 'ReviewActivity',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.6',
  implStatus: 'PLANNED',
  params: {
    projectSetId: p('项目集', ref('ProjectSet'), true, 'BIZ_ADMIN'),
    kindCode: p('评审种类', ref('ReviewKind'), true, 'BIZ_ADMIN'),
    rubricChoice: p(
      '评分模型的选用',
      str,
      true,
      'BIZ_ADMIN',
      '已开评评审活动的基线、某个评分模型的初始基线、导入，或暂不选',
    ),
  },
  preconditions: [
    {
      id: 'uniquePerSetAndKind',
      level: 'BLOCK',
      label: '这个项目集还没有这种评审的评审活动',
      implStatus: 'PLANNED',
      holds: (c) => !c.activityExistsForSetAndKind,
    },
    {
      id: 'kindActive',
      level: 'BLOCK',
      label: '评审种类未停用',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.kindActive,
    },
    {
      id: 'rubricChosen',
      level: 'BLOCK',
      label: '明确选择了评分模型（含「暂不选，稍后导入」）',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.rubricChosen,
    },
  ],
  effects: [
    '新建评审活动，复制评审种类的「是否必需」「是否允许撤回」与所需的研发管理材料类别',
    '所选内容复制为本评审活动的临时基线',
    '为项目集里的每个项目建立评审项',
  ],
  audit: '记录建立人、时间、项目集、评审种类与评分模型来源',
  implementedBy: [
    { file: 'packages/application/src/reviews/manage.ts', exportName: 'createReview' },
  ],
};

export interface ScheduleSessionContext {
  activityClosed: boolean;
  itemsAllInActivity: boolean;
  itemsNotEnded: boolean;
}

export const scheduleSession: ActionDef<ScheduleSessionContext> = {
  name: 'scheduleSession',
  label: '安排评审会',
  on: 'ReviewSession',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §3.7',
  implStatus: 'PARTIAL',
  params: {
    reviewActivityId: p('评审活动', ref('ReviewActivity'), true, 'BIZ_ADMIN'),
    scheduledAt: p('时间', time, false, 'BIZ_ADMIN'),
    expertsPerProject: p('每个项目需要的专家人数', int, true, 'BIZ_ADMIN'),
    reviewItemIds: p('参会的评审项', { kind: 'list', of: ref('ReviewItem') }, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'activityOpen',
      level: 'BLOCK',
      label: '评审活动未关闭',
      implStatus: 'PLANNED',
      holds: (c) => !c.activityClosed,
    },
    {
      id: 'itemsInActivity',
      level: 'BLOCK',
      label: '参会的评审项都属于这个评审活动',
      implStatus: 'PLANNED',
      holds: (c) => c.itemsAllInActivity,
    },
    {
      id: 'itemsNotEnded',
      level: 'BLOCK',
      label: '参会的评审项都尚未结束',
      implStatus: 'PLANNED',
      holds: (c) => c.itemsNotEnded,
    },
  ],
  effects: ['新建评审会', '为每个参会的评审项新建筹备中的执行节点', '可发站内通知'],
  audit: '记录安排人、时间、评审会与参会项目',
  implementedBy: [
    { file: 'packages/application/src/reviews/manage.ts', exportName: 'setReviewProjects' },
  ],
};

export interface CompleteScoringContext {
  scoring: boolean;
  allExpertsSubmitted: boolean;
}

export const completeScoring: ActionDef<CompleteScoringContext> = {
  name: 'completeScoring',
  label: '出分',
  on: 'ReviewExecution',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §6.3',
  implStatus: 'IMPLEMENTED',
  params: {
    executionId: p('执行节点', ref('ReviewExecution'), true, 'BIZ_ADMIN'),
    summaryComment: p('汇总意见', str, false, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'scoring',
      level: 'BLOCK',
      label: '执行节点处于专家评审中',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.scoring,
    },
    {
      id: 'allSubmitted',
      level: 'BLOCK',
      label: '全部有效专家都已提交',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.allExpertsSubmitted,
    },
  ],
  effects: [
    '确定性汇总出分，写入总体评分与结果',
    '执行节点转为已完成，记下出分时间',
    '评审项的结果随之投影',
  ],
  audit: '记录出分人、时间、总分与结果',
  implementedBy: [
    {
      file: 'packages/domain/src/activities/review/execution/finish.ts',
      exportName: 'completeReviewExecution',
    },
    { file: 'packages/application/src/executions/finish.ts', exportName: 'completeExecution' },
  ],
};

export interface RevokeExecutionContext {
  activityAllowsRevoke: boolean;
  isMainChainLeaf: boolean;
  reasonGiven: boolean;
}

export const revokeExecution: ActionDef<RevokeExecutionContext> = {
  name: 'revokeExecution',
  label: '撤回执行节点（含打分中异常中止）',
  on: 'ReviewExecution',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §6.3',
  implStatus: 'PARTIAL',
  params: {
    executionId: p('执行节点', ref('ReviewExecution'), true, 'BIZ_ADMIN'),
    reason: p('原因', str, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'revokeAllowed',
      level: 'BLOCK',
      label: '评审活动允许撤回（初验、终验禁用）',
      implStatus: 'PLANNED',
      holds: (c) => c.activityAllowsRevoke,
    },
    {
      id: 'leafOnly',
      level: 'BLOCK',
      label: '只能撤回主链末端的节点',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.isMainChainLeaf,
    },
    {
      id: 'reasonGiven',
      level: 'BLOCK',
      label: '填写了撤回原因',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.reasonGiven,
    },
  ],
  effects: [
    '节点标为已撤回，作为旁枝保留，不覆盖',
    '不消耗再评次数',
    '评审项的结果回到前一个有效节点',
  ],
  audit: '记录撤回人、时间与原因',
  implementedBy: [
    {
      file: 'packages/domain/src/activities/review/execution/finish.ts',
      exportName: 'planRevokeOrAbortExecution',
    },
    { file: 'packages/application/src/executions/finish.ts', exportName: 'revokeExecution' },
  ],
};

export interface CloseRetryContext {
  resultRetryable: boolean;
  reasonGiven: boolean;
}

export const closeRetry: ActionDef<CloseRetryContext> = {
  name: 'closeRetry',
  label: '终止再评',
  on: 'ReviewItem',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §2.4',
  implStatus: 'PLANNED',
  params: {
    reviewItemId: p('评审项', ref('ReviewItem'), true, 'BIZ_ADMIN'),
    reason: p('原因', str, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'retryable',
      level: 'BLOCK',
      label: '评审项的结果是未通过可再评',
      implStatus: 'PLANNED',
      holds: (c) => c.resultRetryable,
    },
    {
      id: 'reasonGiven',
      level: 'BLOCK',
      label: '填写了终止原因',
      implStatus: 'PLANNED',
      holds: (c) => c.reasonGiven,
    },
  ],
  effects: ['评审项的结论定为未通过不可再评', '不新建、不改动执行节点', '之后照常做意见汇总与签字'],
  audit: '记录终止人、时间与原因',
};

export const reviewActions = [
  createReviewActivity,
  scheduleSession,
  completeScoring,
  revokeExecution,
  closeRetry,
] as ActionDef<unknown>[];
