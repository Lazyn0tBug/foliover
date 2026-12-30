/**
 * 评审的其余动作（DOC-02 §8.3）：分配或挑选专家、更换专家、录入客观数据、打分、出分、
 * 再评、作废、选用评审模型、评审确认、维护专家组。
 */
import type { ActionDef } from '../kernel.ts';
import { at, block, int, listOf, p, ref, shape, str, warn, type Facts } from '../define.ts';
import { roundsExhausted, type ReviewRule, type RoundFact } from './logic.ts';

const APP = 'packages/application/src';
const DOMAIN = 'packages/domain/src';

/** 再评所需的事实：评审规则与该评审项的轮次 */
export interface RoundDecisionContext {
  rule: ReviewRule;
  rounds: readonly RoundFact[];
  /** 评审项已排进一场评审会，等待开评 */
  scheduled: boolean;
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
      id: 'scheduled',
      level: 'BLOCK',
      label: '评审项已排进新的一场评审会（再评另记一场）',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.scheduled,
    },
  ],
  effects: [
    '新建一轮，接在最后一个未作废的轮次之后，不覆盖历史',
    '项目人员整改、更新评审材料后再评，沿用同一评审模型与评分模型',
  ],
  audit: '记录操作人、时间与评审项',
  implementedBy: [at(`${APP}/executions/create.ts`, 'createExecution')],
};

/** 评审确认所需的事实：评审规则、要确认的那一轮，签字材料是否已选 */
export interface RoundConfirmContext {
  rule: ReviewRule;
  round: RoundFact;
  /** 评审规则的确认依据为签字材料时，是否选了本项目的签字材料 */
  signedMaterialProvided: boolean;
}

export const confirmReview: ActionDef<RoundConfirmContext> = {
  name: 'confirmReview',
  label: '评审确认',
  on: 'Confirmation',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-02 §8.3',
  implStatus: 'IMPLEMENTED',
  params: {
    reviewRoundId: p('评审轮次', ref('ReviewRound'), true, 'BIZ_ADMIN'),
    materialIds: p('依据资料', listOf(ref('Material')), false, 'BIZ_ADMIN'),
    note: p('说明', str, false, 'BIZ_ADMIN'),
    supersedesId: p('更正的上一条', ref('Confirmation'), false, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'roundScored',
      level: 'BLOCK',
      label: '这一轮已出分、未作废',
      implStatus: 'IMPLEMENTED',
      holds: (c) =>
        c.round.lifecycle === 'COMPLETED' && !c.round.isRevoked && c.round.outcome !== null,
    },
    {
      id: 'signedMaterial',
      level: 'BLOCK',
      label: '确认依据为签字材料时，选了本项目的签字材料',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.rule.confirmBasis !== 'SIGNED_MATERIAL' || c.signedMaterialProvided,
    },
  ],
  effects: [
    '这一轮的确认登记，项目人员收到通知、看到这一轮的结论与意见',
    '决定性评审确认通过后，按环节推出项目的环节；次数用尽不改变结局，研发中止另行登记',
    '评审项有结论时，评审任务上本项目随之完成',
    '按评分结果确认的评审可以一次确认各项目最后一次已出分的结果',
  ],
  audit: '记录确认人、时间、轮次、结果与依据',
  implementedBy: [
    at(`${APP}/review-confirmations.ts`, 'confirmReviewRound'),
    at(`${APP}/review-confirmations.ts`, 'confirmReviewAll'),
    at(`${DOMAIN}/review/confirm.ts`, 'planReviewConfirmation'),
  ],
};

export const reviewFactActions: ActionDef<Facts>[] = [
  {
    name: 'assignFromGroup',
    label: '从专家组分配专家',
    on: 'ReviewAssignment',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      reviewId: p('评审', ref('Review'), true, 'BIZ_ADMIN'),
      plan: p('每个项目的专家', shape('项目与专家的对应'), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('inGroup', '专家属于专家组', 'IMPLEMENTED'),
      block('avoidanceClear', '不命中回避', 'IMPLEMENTED'),
      block('withinLimit', '不超过每位专家的项目上限', 'IMPLEMENTED'),
      warn('enoughPerProject', '每个项目都分到了所需人数', 'IMPLEMENTED'),
    ],
    effects: ['每位专家一个评审分派，包含分配给这位专家的项目'],
    audit: '记录分配人、时间与分配结果',
    implementedBy: [
      at(`${DOMAIN}/review/assignments/dispatch.ts`, 'planDispatch'),
      at(`${APP}/assignments/dispatch.ts`, 'confirmDispatch'),
    ],
    concept: 'Dispatch',
  },
  {
    name: 'selectExperts',
    label: '挑选专家',
    on: 'ReviewAssignment',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      reviewId: p('评审', ref('Review'), true, 'BIZ_ADMIN'),
      expertIds: p('专家', listOf(ref('Person')), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('expertsTagged', '人员有专家角色', 'IMPLEMENTED'),
      block('noRoleConflict', '不是组织评审的业务管理员，也不是参评项目的项目人员', 'IMPLEMENTED'),
    ],
    effects: ['每位专家一个评审分派，包含全部参评项目'],
    audit: '记录挑选人、时间与专家',
    implementedBy: [at(`${APP}/assignments/select-experts.ts`, 'selectFormalExperts')],
  },
  {
    name: 'replaceExpert',
    label: '更换专家',
    on: 'ReviewAssignment',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      reviewId: p('评审', ref('Review'), true, 'BIZ_ADMIN'),
      fromExpertId: p('原专家', ref('Person'), true, 'BIZ_ADMIN'),
      toExpertId: p('替换的专家', ref('Person'), true, 'BIZ_ADMIN'),
      reason: p('原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('notSubmitted', '原专家在该轮未提交', 'IMPLEMENTED'),
      block('replacementQualified', '替换的专家满足同样的前提条件', 'IMPLEMENTED'),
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
    implStatus: 'IMPLEMENTED',
    params: {
      roundId: p('评审轮次', ref('ReviewRound'), true, 'BIZ_ADMIN'),
      expertId: p('专家', ref('Person'), true, 'BIZ_ADMIN'),
      sheet: p('打分表', shape('文件信息'), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('roundScoring', '轮次在打分中', 'IMPLEMENTED'),
      block('expertHasTask', '该专家分派了该项目', 'IMPLEMENTED'),
    ],
    effects: ['按评估项的行与格读回，打分已提交，方式为上传打分表'],
    audit: '记录上传人、时间、专家与文件校验值',
    implementedBy: [at(`${APP}/executions/score-sheet.ts`, 'uploadScoreSheet')],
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
      at(`${DOMAIN}/review/execution/finish.ts`, 'completeReviewExecution'),
      at(`${APP}/executions/finish.ts`, 'completeExecution'),
    ],
  },
  {
    name: 'revokeRound',
    label: '作废一轮',
    on: 'ReviewRound',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      roundId: p('评审轮次', ref('ReviewRound'), true, 'BIZ_ADMIN'),
      reason: p('原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('notScoring', '轮次已出分，或在筹备中还没有开评；打分中的不能作废', 'IMPLEMENTED'),
      block('lastRound', '只能作废最后一个未作废的轮次', 'IMPLEMENTED'),
      block('reasonGiven', '填写了原因', 'IMPLEMENTED'),
    ],
    effects: ['该轮标为作废，保留记录，不计入评审次数', '评审项的状态按其余有效的轮次重新推出'],
    audit: '记录作废人、时间、轮次与原因',
    implementedBy: [
      at(`${DOMAIN}/review/execution/finish.ts`, 'planRevokeOrAbortExecution'),
      at(`${APP}/executions/finish.ts`, 'revokeExecution'),
    ],
  },
  {
    name: 'selectReviewModel',
    label: '选用评审模型',
    on: 'Review',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      reviewId: p('评审', ref('Review'), true, 'BIZ_ADMIN'),
      reviewModelId: p('评审模型', ref('ReviewModel'), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('modelActive', '评审模型已启用', 'IMPLEMENTED'),
      block('notStarted', '评审尚未开评', 'IMPLEMENTED'),
    ],
    effects: [
      '评审改用所选评审模型，同步为评审任务的评审模型；评审上不另改规则',
      '开评前修改评审模型即对本评审生效，开评后不再影响',
    ],
    audit: '记录选用人、时间、评审与评审模型',
    implementedBy: [
      at('packages/application/src/reviews/manage.ts', 'updateReview'),
      at('packages/application/src/task-reviews.ts', 'syncTaskToReview'),
      at('packages/domain/src/review/review-rules.ts', 'assertReviewModelChangeable'),
    ],
  },
  {
    name: 'editExpertGroup',
    label: '维护专家组',
    on: 'ExpertGroup',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.3',
    implStatus: 'IMPLEMENTED',
    params: {
      name: p('名称', str, true, 'BIZ_ADMIN'),
      memberIds: p('成员', listOf(ref('Person')), true, 'BIZ_ADMIN'),
    },
    preconditions: [block('membersAreExperts', '成员有专家角色', 'IMPLEMENTED')],
    effects: ['专家组更新'],
    audit: '记录维护人、时间与前后成员',
    implementedBy: [
      at(`${APP}/expert-groups.ts`, 'createExpertGroup'),
      at(`${APP}/expert-groups.ts`, 'updateExpertGroup'),
    ],
  },
];
