/**
 * 动作「开评」（DOC-02 §8.3）：前提条件分拦截与提示两级。测试、检查与材料的结果从不拦截开评。
 */
import type { ActionDef } from '../kernel.ts';
import { at, p, ref } from '../define.ts';

/** 判断能否开评所需的事实，由用例层在执行前读出 */
export interface StartScoringContext {
  round: { lifecycle: 'PREPARING' | 'SCORING' | 'COMPLETED'; isRevoked: boolean };
  baseline: { confirmed: boolean; savedAfterConfirm: boolean; formulaErrorCount: number } | null;
  reviewMode: 'EXPERT_GROUP' | 'FORMAL_MEETING';
  /** 评审已选用评审模型且仍在启用中（已记下评审规则的不再看评审模型） */
  reviewModelReady: boolean;
  experts: readonly {
    personId: string;
    isExpert: boolean;
    avoidanceHit: boolean;
    /** 是组织这个评审的业务管理员 */
    isOrganizer: boolean;
    /** 是参评项目的项目人员 */
    isProjectMember: boolean;
  }[];
  /** 评分模型含客观项时，客观数据是否录完；不含客观项为是 */
  objectiveComplete: boolean;
  /** 评审项已排进一场评审会，等待开评 */
  scheduled: boolean;
  /** 评审项已有结论（通过、次数用尽）或已关闭 */
  itemClosed: boolean;
  /** 只用于提示 */
  missingMaterials: readonly string[];
  noticeSent: boolean;
  pendingChecks: readonly string[];
}

export const startScoring: ActionDef<StartScoringContext> = {
  name: 'startScoring',
  label: '开评',
  on: 'ReviewRound',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-02 §8.3',
  implStatus: 'PARTIAL',
  params: {
    reviewItemId: p('参评的评审项', ref('ReviewItem'), true, 'BIZ_ADMIN'),
  },
  preconditions: [
    {
      id: 'scheduled',
      level: 'BLOCK',
      label: '评审项已排进一场评审会，等待开评',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.scheduled,
    },
    {
      id: 'roundPreparing',
      level: 'BLOCK',
      label: '轮次处于筹备中且未作废',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.round.lifecycle === 'PREPARING' && !c.round.isRevoked,
    },
    {
      id: 'baselineConfirmed',
      level: 'BLOCK',
      label: '评分模型基线已确认，且确认后未再保存',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.baseline !== null && c.baseline.confirmed && !c.baseline.savedAfterConfirm,
    },
    {
      id: 'formulasValid',
      level: 'BLOCK',
      label: '评分模型的公式没有错误',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.baseline !== null && c.baseline.formulaErrorCount === 0,
    },
    {
      id: 'reviewModelReady',
      level: 'BLOCK',
      label: '评审已选用启用中的评审模型',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.reviewModelReady,
    },
    {
      id: 'enoughExperts',
      level: 'BLOCK',
      label: '至少分派了一位专家',
      implStatus: 'IMPLEMENTED',
      holds: (c) => new Set(c.experts.map((e) => e.personId)).size >= 1,
    },
    {
      id: 'expertsTagged',
      level: 'BLOCK',
      label: '每位专家都有专家角色',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.experts.every((e) => e.isExpert),
    },
    {
      id: 'noRoleConflict',
      level: 'BLOCK',
      label: '组织评审的业务管理员与参评项目的项目人员不担任专家',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.experts.every((e) => !e.isOrganizer && !e.isProjectMember),
    },
    {
      id: 'avoidanceClear',
      level: 'BLOCK',
      label: '专家组评审的专家不命中回避（同行业、同部门）',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.reviewMode !== 'EXPERT_GROUP' || c.experts.every((e) => !e.avoidanceHit),
    },
    {
      id: 'objectiveComplete',
      level: 'BLOCK',
      label: '评分模型含客观项时，客观数据已录完',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.objectiveComplete,
    },
    {
      id: 'itemOpen',
      level: 'BLOCK',
      label: '评审项未终结，评审次数未用尽',
      implStatus: 'PARTIAL',
      holds: (c) => !c.itemClosed,
    },
    {
      id: 'materialsPresent',
      level: 'WARN',
      label: '材料清单中必需的材料都已上传',
      implStatus: 'PLANNED',
      holds: (c) => c.missingMaterials.length === 0,
    },
    {
      id: 'noticeSent',
      level: 'WARN',
      label: '通知已发出',
      implStatus: 'PLANNED',
      holds: (c) => c.noticeSent,
    },
    {
      id: 'checksDone',
      level: 'WARN',
      label: '排在评审之前的测试或检查已完成',
      implStatus: 'PLANNED',
      holds: (c) => c.pendingChecks.length === 0,
    },
  ],
  effects: [
    '轮次由筹备中转为打分中，记下开评时间',
    '这一轮记到等待开评的日程上，日程记下实际开评时间',
    '按评审规则写入本轮的分数上限',
    '评审内第一次开评时冻结评审规则与评审基线，解除评分模型的绑定',
    '冻结本轮的客观数据与项目文档基线',
    '含该项目的评审分派锁定',
  ],
  audit: '记录开评人、时间与评审项',
  implementedBy: [
    at('packages/domain/src/review/execution/start.ts', 'assertCanStartExecution'),
    at('packages/application/src/executions/start.ts', 'startExecution'),
    at('packages/application/src/review-sessions.ts', 'attachExecutionToSchedule'),
    at('packages/application/src/review-rule.ts', 'requireReviewRuleForStart'),
    at('packages/application/src/review-rule.ts', 'freezeReviewRule'),
  ],
};
