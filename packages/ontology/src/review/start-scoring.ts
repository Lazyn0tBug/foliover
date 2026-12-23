/**
 * 切片样例：动作「开评」（发起专家评审，DOC-00 §2.3）。
 * 前置条件分拦截与提示两级；每条注明实施状态，与现行的开评检查对照。
 */
import type { ActionDef } from '../kernel.ts';

/** 判断能否开评所需的全部事实，由用例层在执行前读出 */
export interface StartScoringContext {
  execution: {
    lifecycleStatus: 'PREPARING' | 'SCORING' | 'COMPLETED';
    isRevoked: boolean;
    objectiveComplete: boolean;
  };
  baseline: { confirmed: boolean; savedAfterConfirm: boolean; formulaErrorCount: number } | null;
  session: { expertsPerProject: number; noticeSent: boolean };
  experts: readonly { personId: string; isExpert: boolean; avoidanceHit: boolean }[];
  /** 文档清单里该环节应交、项目文档基线里还没有版本的文档类别 */
  missingDueDocuments: readonly string[];
  /** 同一环节里顺序在前、该项目尚未「通过且结束」的评审活动 */
  earlierActivitiesNotDone: readonly string[];
}

export const startScoring: ActionDef<StartScoringContext> = {
  name: 'startScoring',
  label: '开评（发起专家评审）',
  on: 'ReviewExecution',
  actor: 'BIZ_ADMIN',
  docRef: 'DOC-00 §2.3',
  implStatus: 'PARTIAL',
  params: {
    executionId: {
      label: '执行节点',
      type: { kind: 'ref', object: 'ReviewExecution' },
      required: true,
      maintainedBy: 'BIZ_ADMIN',
    },
  },
  preconditions: [
    {
      id: 'executionPreparing',
      level: 'BLOCK',
      label: '执行节点处于筹备中且未撤回',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.execution.lifecycleStatus === 'PREPARING' && !c.execution.isRevoked,
    },
    {
      id: 'baselineConfirmed',
      level: 'BLOCK',
      label: '评审基线已确认，且确认后未再保存',
      implStatus: 'PARTIAL',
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
      id: 'objectiveComplete',
      level: 'BLOCK',
      label: '客观数据全部录完',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.execution.objectiveComplete,
    },
    {
      id: 'enoughExperts',
      level: 'BLOCK',
      label: '专家人数达到本场评审会每个项目需要的人数（现行只要求至少 1 位）',
      implStatus: 'PARTIAL',
      holds: (c) => c.experts.length >= Math.max(1, c.session.expertsPerProject),
    },
    {
      id: 'noDuplicateExperts',
      level: 'BLOCK',
      label: '专家名单没有重复人员',
      implStatus: 'IMPLEMENTED',
      holds: (c) => new Set(c.experts.map((e) => e.personId)).size === c.experts.length,
    },
    {
      id: 'expertsTagged',
      level: 'BLOCK',
      label: '每位承办人都有专家标记',
      implStatus: 'PLANNED',
      holds: (c) => c.experts.every((e) => e.isExpert),
    },
    {
      id: 'avoidanceClear',
      level: 'BLOCK',
      label: '专家与项目不命中回避规则（同行业、同部门、项目人员）',
      implStatus: 'IMPLEMENTED',
      holds: (c) => c.experts.every((e) => !e.avoidanceHit),
    },
    {
      id: 'dueDocumentsPresent',
      level: 'WARN',
      label: '该环节应交的文档都已上传',
      implStatus: 'PLANNED',
      holds: (c) => c.missingDueDocuments.length === 0,
    },
    {
      id: 'noticeSent',
      level: 'WARN',
      label: '评审会通知已发出',
      implStatus: 'PLANNED',
      holds: (c) => c.session.noticeSent,
    },
    {
      id: 'earlierReviewsDone',
      level: 'WARN',
      label: '同一环节里顺序在前的评审，该项目已「通过且结束」（现行的显式依赖是拦截，改为提示）',
      implStatus: 'PARTIAL',
      holds: (c) => c.earlierActivitiesNotDone.length === 0,
    },
  ],
  effects: [
    '执行节点由筹备中转为专家评审中，记下开评时间',
    '冻结本轮的评分模型快照与客观数据',
    '评审活动内第一次开评时冻结评审基线，解除评分模型的绑定',
    '评审会与评审活动转为进行中',
    '含该项目的评审任务锁定',
  ],
  audit: '记录开评人、时间、执行节点、评审项与评审会',
  implementedBy: [
    {
      file: 'packages/domain/src/activities/review/execution/start.ts',
      exportName: 'assertCanStartExecution',
    },
    { file: 'packages/application/src/executions/start.ts', exportName: 'startExecution' },
  ],
};
