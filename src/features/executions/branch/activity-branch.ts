import type { ActivityDetail, ActivityExecution } from '../../../api/executions.ts';

/**
 * 活动分支时间线的纯规则（不碰网络与界面，配单测）：
 * 主链与撤回旁枝怎么数、哪个节点是末端、谁能对哪个节点做什么。
 */

/** 有未撤回子节点的父节点 id：不在这个集合里的未撤回节点就是主链末端 */
export function parentsWithActiveChild(executions: readonly ActivityExecution[]): Set<string> {
  const s = new Set<string>();
  for (const e of executions) {
    if (!e.isRevoked && e.parentExecutionId) s.add(e.parentExecutionId);
  }
  return s;
}

/** 时间线头部计数：总节点、主链（未撤回）、撤回旁枝 */
export function branchCounts(executions: readonly ActivityExecution[]) {
  const main = executions.filter((e) => !e.isRevoked).length;
  return { total: executions.length, main, revoked: executions.length - main };
}

/** 进行中的节点：同一时间最多一个筹备中、一个打分中（只看未撤回） */
export function inFlightExecutions(executions: readonly ActivityExecution[]) {
  const preparing =
    executions.find((e) => !e.isRevoked && e.lifecycleStatus === 'PREPARING') ?? null;
  const scoring = executions.find((e) => !e.isRevoked && e.lifecycleStatus === 'SCORING') ?? null;
  return { preparing, scoring, hasInFlight: Boolean(preparing || scoring) };
}

/** 能否创建下一个筹备节点：能编排、没有进行中的节点、活动待评或可重评 */
export function canCreateNextExecution(
  activityStatus: ActivityDetail['activity']['status'],
  canOrchestrate: boolean,
  hasInFlight: boolean,
): boolean {
  if (!canOrchestrate || hasInFlight) return false;
  return activityStatus === 'PENDING' || activityStatus === 'FAILED_RETRYABLE';
}

export interface ViewerCaps {
  canOrchestrate: boolean;
  /** 出分前看不到分数的角色 */
  scoreBlind: boolean;
  userId: string;
}

/** 一个节点上当前用户能做的操作 */
export function executionActions(
  exec: ActivityExecution,
  viewer: ViewerCaps,
  activeParents: ReadonlySet<string>,
) {
  const live = !exec.isRevoked;
  const scoring = live && exec.lifecycleStatus === 'SCORING';
  const isLeaf = live && !activeParents.has(exec.id);
  const completed = exec.lifecycleStatus === 'COMPLETED';
  return {
    /** 被指派且仍有效的专家去打分 */
    score:
      !viewer.scoreBlind &&
      scoring &&
      (exec.experts ?? []).some((ex) => ex.userId === viewer.userId && ex.status === 'ASSIGNED'),
    /** 编排者看打分进度并出分 */
    manage: viewer.canOrchestrate && scoring,
    /** 看结果明细（含已撤回的已出分节点） */
    viewResult: !viewer.scoreBlind && completed,
    /** 导出：已撤回的不导出 */
    exportResult: !viewer.scoreBlind && completed && live,
    /** 作废筹备中、还没有开评的节点；打分中的不能作废 */
    voidPreparing: viewer.canOrchestrate && live && exec.lifecycleStatus === 'PREPARING',
    /** 只能撤回主链末端的已出分节点 */
    leafRevoke: viewer.canOrchestrate && isLeaf && completed,
  };
}

/** 评分模型快照里的评估项数 */
export function rubricItemCount(exec: Pick<ActivityExecution, 'rubricSnapshot'>): number {
  return exec.rubricSnapshot?.dimensions?.flatMap((d) => d.items).length ?? 0;
}

type BranchExpert = ActivityExecution['experts'][number];

/** 分配专家一行：有效人数与名单（被替换的标注） */
export function expertsLine(experts: readonly BranchExpert[] | undefined) {
  const list = experts ?? [];
  return {
    activeCount: list.filter((x) => x.status === 'ASSIGNED').length,
    text:
      list.length === 0
        ? '暂未指定专家'
        : list
            .map(
              (ex) =>
                `${ex.displayName}(${ex.industryCode}${ex.status === 'REPLACED' ? '·已替换' : ''})`,
            )
            .join('，'),
  };
}

/** 创建节点后的提示 */
export function createdExecutionMessage(depth: number, startImmediately: boolean): string {
  return startImmediately
    ? `已创建并正式启动第 ${depth} 次评审。`
    : `已创建第 ${depth} 次评审「筹备中 (PREPARING)」节点，专家以评审任务的分派为准。`;
}
