import type {
  HybridRubricSchemaDTO,
  ItemScoreDTO,
  OverallItemScoreDTO,
} from '../../../../packages/rubric-core/src/index.ts';
import type { ExecutionDetail, ExecutionProgress } from '../../../api/executions.ts';

/**
 * 评审执行结果页的纯规则（不碰网络与界面，配单测）：
 * 进入页面时该读什么、打分进度怎么算、表格每格显示什么。
 */

export type ResultPageMode = 'progress' | 'preparing' | 'result';

/** 打分中、不能编排的人打开结果页时的提示 */
export const SCORING_RESULT_FORBIDDEN = '评审仍在进行中，出分前禁止查看他人评分或汇总结果';

/**
 * 按执行节点状态决定读哪份数据：打分中读进度（只有能编排的人能看），
 * 筹备中什么都不读，其余（已出分、已撤回）读结果。
 * 打分中且不能编排时返回 forbidden：出分前不许看他人评分或汇总。
 */
export function resultPageMode(
  exec: Pick<ExecutionDetail['execution'], 'isRevoked' | 'lifecycleStatus'>,
  canOrchestrate: boolean,
): ResultPageMode | 'forbidden' {
  if (!exec.isRevoked && exec.lifecycleStatus === 'SCORING') {
    return canOrchestrate ? 'progress' : 'forbidden';
  }
  if (exec.lifecycleStatus === 'PREPARING') return 'preparing';
  return 'result';
}

export type ProgressExpert = ExecutionProgress['experts'][number];

/** 打分进度：只算有效指派（被更换的不算）；没有有效指派时不算全部提交。 */
export function submissionSummary(experts: readonly ProgressExpert[]) {
  const active = experts.filter((e) => e.assignStatus === 'ASSIGNED');
  const submitted = active.filter((e) => e.submitted).length;
  return {
    activeCount: active.length,
    submittedCount: submitted,
    allSubmitted: active.length > 0 && submitted === active.length,
    activeUserIds: active.map((e) => e.userId),
  };
}

/** 总体评分中一项的显示文字 */
export function overallCell(it: OverallItemScoreDTO | undefined): string {
  if (!it) return '—';
  // 填「/」的客观项：计分项按不适用时得分计，通过项不参与判定
  if (it.notApplicable) {
    return it.itemType === 'SCORE' ? `不适用（按 ${it.score ?? 0} 分计）` : '不适用';
  }
  if (it.itemType === 'SCORE')
    return `${it.score ?? '—'}${it.maxScore !== undefined ? ` / ${it.maxScore}` : ''}`;
  if (it.itemType === 'PASS_FAIL') {
    const label = it.passed ? '通过' : '不通过';
    return it.votes ? `${label}（${it.votes.passed}/${it.votes.total} 票通过）` : label;
  }
  return '';
}

/** 专家评分中一项的显示文字 */
export function expertCell(itemType: string, entry: ItemScoreDTO | undefined): string {
  if (!entry) return '—';
  if (itemType === 'SCORE') return entry.score !== undefined ? `${entry.score}` : '—';
  if (itemType === 'PASS_FAIL') return entry.passed ? '通过' : '不通过';
  return '';
}

/** 专家个人主观打分合计（含加分项），保留两位小数；一项都没打时显示「—」。 */
export function sumScores(items: readonly ItemScoreDTO[] | undefined): number | string {
  const nums = (items ?? []).map((r) => r.score).filter((v): v is number => typeof v === 'number');
  if (nums.length === 0) return '—';
  return Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100;
}

/** 未通过的通过项标题，按评分模型里的顺序。 */
export function failedPassTitles(
  rubric: Pick<HybridRubricSchemaDTO, 'dimensions'>,
  failedItemIds: readonly string[],
): string[] {
  return rubric.dimensions
    .flatMap((d) => d.items)
    .filter((it) => failedItemIds.includes(it.itemId))
    .map((it) => it.title);
}

/** 最终得分标题后的说明：截断时写明总分与上限，否则写总满分。 */
export function finalScoreNote(o: {
  capped: boolean;
  totalScore: number | null;
  scoreCap: number | null;
  maxScoreSum: number | null;
}): string {
  if (o.capped) return `（总分 ${o.totalScore}，按本轮上限 ${o.scoreCap} 截断）`;
  if (o.maxScoreSum !== null) return `（总满分 ${o.maxScoreSum}）`;
  return '';
}
