import type { ActivityStatus } from '../research/types.ts';

/**
 * 结果看板读模型（规则统计）。
 * 看板只读：这里只把仓储给出的评审项行做纯计算汇总，不改变任何业务状态，
 * 也不在领域对象上增加统计字段。不含按专家统计的打分，提交进度只含人数。
 * 结果分布、通过与再评只算决定性评审的评审项；建议性评审的评审项不决定结局，另列已评与通过的项数。
 */

/** 评审项的结果分布口径，与评审项状态一一对应。 */
export type DashboardResultBucket = ActivityStatus;

export const DASHBOARD_RESULT_BUCKETS: readonly DashboardResultBucket[] = [
  'PASSED',
  'FAILED_RETRYABLE',
  'FAILED_FINAL',
  'IN_PROGRESS',
  'PENDING',
  'CLOSED',
];

/** 仓储只读聚合查询给出的一行：一个评审项（某项目在某次评审中的评审）。 */
export interface DashboardItemRow {
  activityId: string;
  reviewId: string;
  stageCode: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  projectSetId: string | null;
  status: ActivityStatus;
  /** 建议性评审的评审项 */
  advisory: boolean;
  /** 评审项当前指向的执行节点（换轮、废止后会变；用于判断底层数据是否有变动）。 */
  currentExecutionId?: string | null;
  /** 已开评且未废止的评审轮次数（首评 + 再评）；筹备中的执行节点不计。 */
  roundCount: number;
  /** 当前执行节点处于打分中时：有效分配的专家人数；否则为 0。 */
  scoringAssigned: number;
  /** 当前执行节点处于打分中时：其中已提交的人数；否则为 0。 */
  scoringSubmitted: number;
}

export type DashboardDistribution = Record<DashboardResultBucket, number>;

/** 建议性评审的评审项：已评（有已出分的一次）与通过的项数。 */
export interface AdvisoryStats {
  itemCount: number;
  reviewedCount: number;
  passedCount: number;
}

export interface DashboardGroupStats {
  /** 决定性评审的评审项数与涉及的项目数 */
  itemCount: number;
  projectCount: number;
  distribution: DashboardDistribution;
  /** 经历过再评的评审项数。 */
  retriedItemCount: number;
  /** 再评总次数（每个评审项的轮次数减一后相加）。 */
  retryCount: number;
  /** 正在打分的评审项数，以及这些评审项的专家人数与已提交人数（只含人数）。 */
  scoringItemCount: number;
  scoringAssigned: number;
  scoringSubmitted: number;
  advisory: AdvisoryStats;
}

export function emptyDistribution(): DashboardDistribution {
  return {
    PASSED: 0,
    FAILED_RETRYABLE: 0,
    FAILED_FINAL: 0,
    IN_PROGRESS: 0,
    PENDING: 0,
    CLOSED: 0,
  };
}

export function summarizeDashboardItems(rows: readonly DashboardItemRow[]): DashboardGroupStats {
  const distribution = emptyDistribution();
  const projects = new Set<string>();
  let retriedItemCount = 0;
  let retryCount = 0;
  let scoringItemCount = 0;
  let scoringAssigned = 0;
  let scoringSubmitted = 0;
  const advisory: AdvisoryStats = { itemCount: 0, reviewedCount: 0, passedCount: 0 };
  let decisiveCount = 0;
  for (const row of rows) {
    if (row.advisory) {
      advisory.itemCount += 1;
      if (row.roundCount > 0) advisory.reviewedCount += 1;
      if (row.status === 'PASSED') advisory.passedCount += 1;
    } else {
      decisiveCount += 1;
      distribution[row.status] += 1;
      projects.add(row.projectId);
      if (row.roundCount > 1) {
        retriedItemCount += 1;
        retryCount += row.roundCount - 1;
      }
    }
    if (row.scoringAssigned > 0) {
      scoringItemCount += 1;
      scoringAssigned += row.scoringAssigned;
      scoringSubmitted += Math.min(row.scoringSubmitted, row.scoringAssigned);
    }
  }
  return {
    itemCount: decisiveCount,
    projectCount: projects.size,
    distribution,
    retriedItemCount,
    retryCount,
    scoringItemCount,
    scoringAssigned,
    scoringSubmitted,
    advisory,
  };
}

/**
 * 按维度分组汇总。keyOf 返回分组键（如项目集 id，未分批为 null）；
 * 结果按 order 给出的键顺序排列，order 里没有的键排在最后（按首次出现）。
 */
export function groupDashboardItems<K>(
  rows: readonly DashboardItemRow[],
  keyOf: (row: DashboardItemRow) => K,
  order: readonly K[] = [],
): Array<{ key: K; stats: DashboardGroupStats }> {
  const groups = new Map<K, DashboardItemRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const rank = new Map(order.map((k, i) => [k, i] as const));
  const keys = [...groups.keys()];
  const firstSeen = new Map(keys.map((k, i) => [k, i] as const));
  keys.sort((a, b) => {
    const ra = rank.get(a) ?? order.length + firstSeen.get(a)!;
    const rb = rank.get(b) ?? order.length + firstSeen.get(b)!;
    return ra - rb;
  });
  return keys.map((key) => ({ key, stats: summarizeDashboardItems(groups.get(key)!) }));
}
