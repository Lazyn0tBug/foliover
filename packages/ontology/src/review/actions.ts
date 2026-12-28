/**
 * 评审的其余动作（DOC-02 §8.3）：分配或挑选专家、更换专家、录入客观数据、打分、出分、
 * 再评、撤回、判定终止立项与研发中止、评审确认、维护专家组。
 */
import type { ActionDef } from '../kernel.ts';
import { at, block, int, listOf, p, ref, shape, str, warn, type Facts } from '../define.ts';
import { roundsExhausted, type ReviewRule, type ReviewStage, type RoundFact } from './logic.ts';

const APP = 'packages/application/src';
const DOMAIN = 'packages/domain/src';

/** 再评与判定所需的事实：评审所在的环节、评审规则与该评审项的轮次 */
export interface RoundDecisionContext {
  stage: ReviewStage;
  rule: ReviewRule;
  rounds: readonly RoundFact[];
  terminated: boolean;
  reasonGiven: boolean;
}

const lastFailed = (c: RoundDecisionContext) => {
  const live = c.rounds.filter((r) => !r.isRevoked && r.lifecycle === 'COMPLETED');
  return live.length > 0 && live.at(-1)?.outcome === 'FAILED';
};

export const startNextRound: ActionDef<RoundDecisionContext> = {
  name: 'startNextRound',
  label: '再评',
  on: 'ReviewRound',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-02 §8.3',
  implStatus: 'PARTIAL',
  params: {
    reviewItemId: p('评审项', ref('ReviewItem'), true, 'BIZ_ADMIN'),
    sessionId: p('评审会', ref('ReviewSession'), true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'lastFailed',
      level: 'BLOCK',
      label: '上一轮未通过',
      implStatus: 'IMPLEMENTED',
      holds: lastFailed,
    },
    {
      id: 'notExhausted',
      level: 'BLOCK',
      label: '评审次数未用尽',
      implStatus: 'PARTIAL',
      holds: (c) => !roundsExhausted(c.rule, c.rounds),
    },
    {
      id: 'notTerminated',
      level: 'BLOCK',
      label: '评审项未终结',
      implStatus: 'PLANNED',
      holds: (c) => !c.terminated,
    },
  ],
  effects: ['新建一轮，接在最后一个未撤回的轮次之后，不覆盖历史'],
  audit: '记录操作人、时间、评审项与评审会',
  implementedBy: [at(`${APP}/executions/create.ts`, 'createExecution')],
};

export const terminateInitiation: ActionDef<RoundDecisionContext> = {
  name: 'terminateInitiation',
  label: '判定终止立项',
  on: 'ReviewItem',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-02 §8.3',
  implStatus: 'PLANNED',
  params: {
    reviewItemId: p('评审项', ref('ReviewItem'), true, 'BIZ_ADMIN'),
    reason: p('原因', str, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'initiationReview',
      level: 'BLOCK',
      label: '评审在立项环节',
      implStatus: 'PLANNED',
      holds: (c) => c.stage === 'INITIATION',
    },
    {
      id: 'exhausted',
      level: 'BLOCK',
      label: '评审次数已用尽',
      implStatus: 'PLANNED',
      holds: (c) => roundsExhausted(c.rule, c.rounds),
    },
    {
      id: 'reasonGiven',
      level: 'BLOCK',
      label: '填写了原因',
      implStatus: 'PLANNED',
      holds: (c) => c.reasonGiven,
    },
  ],
  effects: ['评审项终止立项', '项目的结局为未立项'],
  audit: '记录判定人、时间、评审项与原因',
};

export const terminateResearch: ActionDef<RoundDecisionContext> = {
  name: 'terminateResearch',
  label: '判定研发中止',
  on: 'ReviewItem',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-02 §8.3',
  implStatus: 'PLANNED',
  params: {
    reviewItemId: p('评审项', ref('ReviewItem'), true, 'BIZ_ADMIN'),
    reason: p('原因', str, true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'notInitiation',
      level: 'BLOCK',
      label: '评审不在立项环节',
      implStatus: 'PLANNED',
      holds: (c) => c.stage !== 'INITIATION',
    },
    {
      id: 'exhausted',
      level: 'BLOCK',
      label: '评审次数已用尽',
      implStatus: 'PLANNED',
      holds: (c) => roundsExhausted(c.rule, c.rounds),
    },
    {
      id: 'reasonGiven',
      level: 'BLOCK',
      label: '填写了原因',
      implStatus: 'PLANNED',
      holds: (c) => c.reasonGiven,
    },
  ],
  effects: ['评审项研发中止', '项目的结局为研发中止，不再进入后续任务'],
  audit: '记录判定人、时间、评审项与原因',
};

export const reviewFactActions: ActionDef<Facts>[] = [
  {
    name: 'assignFromGroup',
    label: '从专家组分配专家',
    on: 'ReviewAssignment',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'PARTIAL',
    params: {
      sessionId: p('评审会', ref('ReviewSession'), true, 'BIZ_ADMIN'),
      plan: p('每个项目的专家', shape('项目与专家的对应'), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('inGroup', '专家属于专家组', 'PLANNED'),
      block('avoidanceClear', '不命中回避', 'IMPLEMENTED'),
      block('withinLimit', '不超过每位专家的项目上限', 'IMPLEMENTED'),
      warn('enoughPerProject', '每个项目都分到了所需人数', 'IMPLEMENTED'),
    ],
    effects: ['每位专家一个评审分派，包含分配给这位专家的项目'],
    audit: '记录分配人、时间与分配结果',
    implementedBy: [
      at(`${DOMAIN}/tasks/dispatch.ts`, 'planDispatch'),
      at(`${APP}/dispatch.ts`, 'confirmDispatch'),
    ],
    concept: 'Dispatch',
  },
  {
    name: 'selectExperts',
    label: '挑选专家',
    on: 'ReviewAssignment',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'PLANNED',
    params: {
      sessionId: p('评审会', ref('ReviewSession'), true, 'BIZ_ADMIN'),
      expertIds: p('专家', listOf(ref('Person')), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('expertsTagged', '人员有专家身份', 'IMPLEMENTED'),
      block('notSysAdmin', '不是系统管理员', 'IMPLEMENTED'),
    ],
    effects: ['每位专家一个评审分派，包含全部参评项目'],
    audit: '记录挑选人、时间与专家',
  },
  {
    name: 'replaceExpert',
    label: '更换专家',
    on: 'ReviewAssignment',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'PARTIAL',
    params: {
      sessionId: p('评审会', ref('ReviewSession'), true, 'BIZ_ADMIN'),
      fromExpertId: p('原专家', ref('Person'), true, 'BIZ_ADMIN'),
      toExpertId: p('替换的专家', ref('Person'), true, 'BIZ_ADMIN'),
      reason: p('原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('notSubmitted', '原专家在该轮未提交', 'IMPLEMENTED'),
      block('replacementQualified', '替换的专家满足同样的前提条件', 'PARTIAL'),
    ],
    effects: ['原评审分派取消', '新专家得到评审分派'],
    audit: '记录操作人、时间、前后专家与原因',
    implementedBy: [at(`${APP}/executions/replace-expert.ts`, 'replaceExecutionExpert')],
  },
  {
    name: 'enterObjectiveData',
    label: '录入客观数据',
    on: 'ObjectiveData',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      roundId: p('评审轮次', ref('ReviewRound'), true, 'BIZ_ADMIN'),
      itemCode: p('客观项', str, true, 'BIZ_ADMIN'),
      expected: p('应完成数', int, true, 'BIZ_ADMIN'),
      actual: p('已完成数', int, true, 'BIZ_ADMIN'),
      basis: p('依据', str, false, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('roundNotCompleted', '轮次未出分', 'IMPLEMENTED'),
      block('itemInRubric', '客观项在评分模型里', 'IMPLEMENTED'),
    ],
    effects: ['客观数据，保存时按公式算出结果'],
    audit: '记录录入人、时间与前后数值',
    implementedBy: [at(`${APP}/objective.ts`, 'saveExecutionObjective')],
  },
  {
    name: 'submitScore',
    label: '打分',
    on: 'Score',
    actor: 'EXPERT',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      roundId: p('评审轮次', ref('ReviewRound'), true, 'EXPERT'),
      itemScores: p('各评估项得分', shape('评估项编码与得分'), true, 'EXPERT'),
      opinion: p('意见', str, false, 'EXPERT'),
    },
    preconditions: [
      block('ownTask', '评审分派属于本人', 'IMPLEMENTED'),
      block('roundScoring', '轮次在打分中', 'IMPLEMENTED'),
    ],
    effects: ['打分已提交'],
    audit: '记录专家、时间与轮次',
    implementedBy: [at(`${APP}/executions/submission.ts`, 'submitMySubmission')],
  },
  {
    name: 'uploadScoreSheet',
    label: '代传打分表',
    on: 'Score',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'PLANNED',
    params: {
      roundId: p('评审轮次', ref('ReviewRound'), true, 'BIZ_ADMIN'),
      expertId: p('专家', ref('Person'), true, 'BIZ_ADMIN'),
      sheet: p('打分表', shape('文件信息'), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('roundScoring', '轮次在打分中', 'PLANNED'),
      block('expertHasTask', '该专家分派了该项目', 'PLANNED'),
    ],
    effects: ['按评估项的行与格读回，打分已提交，方式为上传打分表'],
    audit: '记录上传人、时间、专家与文件校验值',
  },
  {
    name: 'completeScoring',
    label: '出分',
    on: 'ReviewRound',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: { roundId: p('评审轮次', ref('ReviewRound'), true, 'BIZ_ADMIN') },
    preconditions: [
      block('roundScoring', '轮次在打分中', 'IMPLEMENTED'),
      block('allSubmitted', '该轮全部有效专家都已提交', 'IMPLEMENTED'),
    ],
    effects: ['按冻结的基线算出总分，应用本轮分数上限', '得出通过或未通过'],
    audit: '记录出分人、时间、总分与结果',
    implementedBy: [
      at(`${DOMAIN}/activities/review/execution/finish.ts`, 'completeReviewExecution'),
      at(`${APP}/executions/finish.ts`, 'completeExecution'),
    ],
  },
  {
    name: 'revokeRound',
    label: '撤回一轮',
    on: 'ReviewRound',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      roundId: p('评审轮次', ref('ReviewRound'), true, 'BIZ_ADMIN'),
      reason: p('原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('revokeAllowed', '评审允许撤回（初验、终验评审不允许）', 'PARTIAL'),
      block('lastRound', '只能撤回最后一个未撤回的轮次', 'IMPLEMENTED'),
      block('reasonGiven', '填写了原因', 'IMPLEMENTED'),
    ],
    effects: ['该轮标为撤回，保留记录，不计入评审次数', '打分中撤回时按已出分并撤回收口'],
    audit: '记录撤回人、时间、轮次与原因',
    implementedBy: [
      at(`${DOMAIN}/activities/review/execution/finish.ts`, 'planRevokeOrAbortExecution'),
      at(`${APP}/executions/finish.ts`, 'revokeExecution'),
    ],
  },
  {
    name: 'confirmReview',
    label: '评审确认',
    on: 'Confirmation',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'PLANNED',
    params: {
      reviewItemId: p('评审项', ref('ReviewItem'), true, 'BIZ_ADMIN'),
      materialIds: p('签字材料', listOf(ref('Material')), false, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('itemConcluded', '评审项已有结论', 'PLANNED'),
      block('signedMaterial', '正式评审会的签字材料已上传', 'PLANNED'),
    ],
    effects: ['评审项的确认登记'],
    audit: '记录登记人、时间与评审项',
  },
  {
    name: 'editExpertGroup',
    label: '维护专家组',
    on: 'ExpertGroup',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'PLANNED',
    params: {
      name: p('名称', str, true, 'BIZ_ADMIN'),
      memberIds: p('成员', listOf(ref('Person')), true, 'BIZ_ADMIN'),
    },
    preconditions: [block('membersAreExperts', '成员有专家身份', 'PLANNED')],
    effects: ['专家组更新'],
    audit: '记录维护人、时间与前后成员',
  },
];
