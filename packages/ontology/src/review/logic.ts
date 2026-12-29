/**
 * 评审的推出值与不变量（DOC-02 §7、§9.3）：评审项的状态、评审次数与下一轮的分数上限、
 * 次数是否用尽，以及轮次链、打分与撤回的不变量。
 */
import type { LogicDef } from '../kernel.ts';
import { at } from '../define.ts';

const FILE = 'packages/ontology/src/review/logic.ts';
const DOMAIN = 'packages/domain/src';

/** 评审规则：评审选用评审模型时复制的一份（DOC-02 §4.3） */
export interface ReviewRule {
  /** 性质：决定性评审给出通过或未通过；建议性评审只给出建议与意见 */
  nature: 'DECISIVE' | 'ADVISORY';
  /** 最多次数 */
  maxRounds: number;
  /** 每一次的分数上限，按次序；缺的或为空即满分 */
  caps: readonly (number | null)[];
  /** 已出分的一次评审能否撤回 */
  allowRevoke: boolean;
  /** 确认依据：签字材料，或评分结果 */
  confirmBasis: 'SIGNED_MATERIAL' | 'SCORE_RESULT';
}

/** 评审所在的环节；次数用尽仍未通过的结局由它决定 */
export type ReviewStage = 'INITIATION' | 'DAILY' | 'INITIAL_ACCEPTANCE' | 'FINAL_ACCEPTANCE';

export interface RoundFact {
  id: string;
  parentRoundId: string | null;
  lifecycle: 'PREPARING' | 'SCORING' | 'COMPLETED';
  outcome: 'PASSED' | 'FAILED' | null;
  isRevoked: boolean;
}

export type ReviewItemStatus =
  | 'PENDING'
  | 'IN_REVIEW'
  | 'FAILED_ROUND'
  | 'PASSED'
  | 'ADVISED'
  | 'INITIATION_TERMINATED'
  | 'RESEARCH_TERMINATED';

/** 未撤回的轮次，按接续顺序排列 */
export function effectiveChain(rounds: readonly RoundFact[]): RoundFact[] {
  const live = rounds.filter((r) => !r.isRevoked);
  const chain: RoundFact[] = [];
  let parent: string | null = null;
  for (;;) {
    const next = live.find((r) => r.parentRoundId === parent);
    if (!next) return chain;
    chain.push(next);
    parent = next.id;
  }
}

/** 已出分的未撤回轮次数，即评审次数 */
export function roundCount(rounds: readonly RoundFact[]): number {
  return effectiveChain(rounds).filter((r) => r.lifecycle === 'COMPLETED').length;
}

/** 次数已用尽：已出分的次数达到最多次数，且最后一轮未通过 */
export function roundsExhausted(rule: ReviewRule, rounds: readonly RoundFact[]): boolean {
  const chain = effectiveChain(rounds);
  return roundCount(rounds) >= rule.maxRounds && chain.at(-1)?.outcome === 'FAILED';
}

/**
 * 评审项的状态：按有效链的最后一轮推出。建议性评审出分即为已出意见；决定性评审次数用尽
 * 仍未通过时，在立项环节为终止立项，在其他环节为研发中止。
 */
export function reviewItemStatus(
  rule: ReviewRule,
  stage: ReviewStage,
  rounds: readonly RoundFact[],
): ReviewItemStatus {
  const last = effectiveChain(rounds).at(-1);
  if (!last) return 'PENDING';
  if (last.lifecycle !== 'COMPLETED') return last.lifecycle === 'SCORING' ? 'IN_REVIEW' : 'PENDING';
  if (rule.nature === 'ADVISORY') return 'ADVISED';
  if (last.outcome === 'PASSED') return 'PASSED';
  if (!roundsExhausted(rule, rounds)) return 'FAILED_ROUND';
  return stage === 'INITIATION' ? 'INITIATION_TERMINATED' : 'RESEARCH_TERMINATED';
}

/** 下一轮的序号与分数上限；为空即满分 */
export function nextRoundCap(
  rule: ReviewRule,
  rounds: readonly RoundFact[],
): { seq: number; cap: number | null } {
  const seq = roundCount(rounds) + 1;
  return { seq, cap: rule.caps[seq - 1] ?? null };
}

export interface ReviewSnapshot {
  rule: ReviewRule;
  rounds: readonly (RoundFact & {
    reviewItemId: string;
    scoreCap: number | null;
    isAborted: boolean;
  })[];
  scores: readonly { roundId: string; expertId: string }[];
}

export interface ReviewViolation {
  rule: string;
  detail: string;
}

/** 逐条核对评审的不变量，返回违反之处 */
export function checkReviewInvariants(s: ReviewSnapshot): ReviewViolation[] {
  const out: ReviewViolation[] = [];
  const seen = new Set<string>();
  for (const sc of s.scores) {
    const key = `${sc.roundId}/${sc.expertId}`;
    if (seen.has(key))
      out.push({
        rule: 'scoreUnique',
        detail: `专家 ${sc.expertId} 在轮次 ${sc.roundId} 有多份打分`,
      });
    seen.add(key);
  }
  const items = new Map<string, typeof s.rounds>();
  for (const r of s.rounds) items.set(r.reviewItemId, [...(items.get(r.reviewItemId) ?? []), r]);
  for (const [item, rounds] of items) {
    const children = new Map<string | null, number>();
    for (const r of rounds) {
      if (r.isRevoked) continue;
      children.set(r.parentRoundId, (children.get(r.parentRoundId) ?? 0) + 1);
    }
    for (const [parent, n] of children) {
      if (n > 1)
        out.push({
          rule: 'oneActiveNext',
          detail: `评审项 ${item} 在 ${parent ?? '开头'} 之后有 ${n} 个未撤回的轮次`,
        });
    }
    const chain = effectiveChain(rounds);
    if (chain.length > s.rule.maxRounds) {
      out.push({
        rule: 'roundsWithinRule',
        detail: `评审项 ${item} 有 ${chain.length} 个未撤回轮次，超过 ${s.rule.maxRounds} 次`,
      });
    }
    chain.forEach((r, i) => {
      const expected = s.rule.caps[i] ?? null;
      const actual = rounds.find((x) => x.id === r.id)?.scoreCap ?? null;
      if (actual !== expected) {
        out.push({
          rule: 'roundsWithinRule',
          detail: `评审项 ${item} 第 ${i + 1} 次的分数上限应为 ${expected ?? '满分'}`,
        });
      }
    });
    if (!s.rule.allowRevoke && rounds.some((r) => r.isRevoked && !r.isAborted)) {
      out.push({
        rule: 'acceptanceNotRevoked',
        detail: `评审项 ${item} 所在评审不允许撤回，却有撤回的轮次`,
      });
    }
  }
  return out;
}

export const reviewLogic: LogicDef[] = [
  {
    name: 'reviewItemStatus',
    label: '评审项的状态',
    kind: 'DERIVED',
    on: ['ReviewItem', 'ReviewRound', 'Review'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PARTIAL',
    rule: '按有效链的最后一轮：无轮次或筹备中为待评，打分中为评审中；建议性评审出分即为已出意见；决定性评审出分通过为通过，未通过且次数未用尽为本轮未通过，次数用尽在立项环节为终止立项、在其他环节为研发中止。',
    implementedBy: at(FILE, 'reviewItemStatus'),
  },
  {
    name: 'nextRoundCap',
    label: '评审次数与下一轮分数上限',
    kind: 'DERIVED',
    on: ['ReviewItem', 'ReviewRound', 'Review'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PARTIAL',
    rule: '评审次数是未撤回的已出分轮次数；下一轮序号对应的分数上限取自评审规则。',
    implementedBy: at(FILE, 'nextRoundCap'),
  },
  {
    name: 'roundsExhausted',
    label: '评审次数是否用尽',
    kind: 'DERIVED',
    on: ['ReviewItem', 'Review'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'PARTIAL',
    rule: '已出分轮次数达到评审规则的最多次数，且最后一轮未通过。',
    implementedBy: at(FILE, 'roundsExhausted'),
  },
  {
    name: 'roundOutcome',
    label: '评审结果',
    kind: 'DERIVED',
    on: ['ReviewRound', 'Score', 'ObjectiveData', 'RubricBaseline'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'IMPLEMENTED',
    rule: '按冻结的基线确定性计算：总分为各计分项相加，再按本轮分数上限取上限；任一通过项不通过即不通过。',
    implementedBy: at('packages/rubric-core/src/hybrid-verdict.ts', 'evaluateExecutionVerdict'),
  },
  {
    name: 'baselineStatus',
    label: '基线的状态',
    kind: 'DERIVED',
    on: ['RubricBaseline'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'IMPLEMENTED',
    rule: '有冻结时间为已冻结；所确认的修订号等于修订号为已确认；否则编制中。',
    implementedBy: at(`${DOMAIN}/review/rubric-model.ts`, 'isBaselineConfirmed'),
  },
  {
    name: 'avoidance',
    label: '回避',
    kind: 'DERIVED',
    on: ['Person', 'Project', 'ProjectMember'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'IMPLEMENTED',
    rule: '同行业、同部门、本项目人员，任一命中即回避（专家组评审）。',
    implementedBy: at(`${DOMAIN}/review/assignments/avoidance.ts`, 'evaluateAvoidance'),
  },
  {
    name: 'scoreUnique',
    label: '每位专家每轮一份打分',
    kind: 'INVARIANT',
    on: ['Score'],
    docRef: 'DOC-02 §7.2 第 2 条',
    implStatus: 'IMPLEMENTED',
    rule: '专家 × 评审轮次唯一。',
    implementedBy: at(FILE, 'checkReviewInvariants'),
  },
  {
    name: 'roundsWithinRule',
    label: '轮次数与分数上限符合评审规则',
    kind: 'INVARIANT',
    on: ['ReviewItem', 'ReviewRound', 'Review'],
    docRef: 'DOC-02 §7.2 第 4 条',
    implStatus: 'PARTIAL',
    rule: '未撤回轮次数不超过最多次数；每一轮的分数上限与评审规则一致。',
    implementedBy: at(FILE, 'checkReviewInvariants'),
  },
  {
    name: 'oneActiveNext',
    label: '每一轮之后至多一个未撤回的轮次',
    kind: 'INVARIANT',
    on: ['ReviewRound'],
    docRef: 'DOC-02 §7.2 第 4 条',
    implStatus: 'IMPLEMENTED',
    rule: '任一轮次（含开头）之后至多一个未撤回的轮次，其余是已撤回的旁枝。',
    implementedBy: at(FILE, 'checkReviewInvariants'),
  },
  {
    name: 'baselineFrozen',
    label: '开评后基线冻结',
    kind: 'INVARIANT',
    on: ['RubricBaseline', 'Review'],
    docRef: 'DOC-02 §7.2 第 5 条',
    implStatus: 'IMPLEMENTED',
    rule: '评审内任一评审项开评后，评审基线不再改变，撤回也不解冻。',
  },
  {
    name: 'taskLocked',
    label: '有完成记录的元任务与开评后的评审规则不再改变',
    kind: 'INVARIANT',
    on: ['Task', 'MetaTask', 'Review'],
    docRef: 'DOC-02 §7.2 第 5 条',
    implStatus: 'PARTIAL',
    rule: '有完成记录的元任务不再改变（必要性除外），还没有完成记录的随时可以调整；任务开始后不能改前置任务；评审开评后，评审规则不再改变。修改模板只影响之后新建的任务。',
  },
  {
    name: 'groupReviewAvoidance',
    label: '专家组评审不命中回避',
    kind: 'INVARIANT',
    on: ['ReviewAssignment', 'Review'],
    docRef: 'DOC-02 §7.2 第 8 条',
    implStatus: 'IMPLEMENTED',
    rule: '专家组评审的评审分派不命中回避；正式评审会的专家选择不做回避校验。',
  },
  {
    name: 'acceptanceNotRevoked',
    label: '不允许撤回的评审，轮次不撤回',
    kind: 'INVARIANT',
    on: ['Review', 'ReviewRound'],
    docRef: 'DOC-02 §7.2 第 14 条',
    implStatus: 'PARTIAL',
    rule: '评审规则不允许撤回时，轮次上没有撤回标记；打分中的中止不受此限。',
    implementedBy: at(FILE, 'checkReviewInvariants'),
  },
];
