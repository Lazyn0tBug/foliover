import type { MetaTaskProgress } from './progress.ts';
import type { MetaTask, Task } from './tasks.ts';

/**
 * 评审任务里由评审推出的元任务（DOC-02 §8.2）。一个评审任务对应一个评审；选择专家、确认评分模型、
 * 录入客观数据、评审打分、出分与意见汇总这些元任务不另外记完成，由评审里的事实推出：
 * - 选择评审模型：任务已选评审模型；
 * - 通知与时间安排：本项目排进的评审会已发出通知（按项目）；
 * - 选择专家：评审已经分派专家；
 * - 确认评分模型：评审基线已确认，且确认的是当前修订；
 * - 录入客观数据：评审已开评（开评前客观数据须录齐）；
 * - 评审打分：本项目这一轮的专家都已提交，或这一轮已出分（按项目）；
 * - 出分与意见汇总：参加评审的项目这一轮都已出分；
 * - 登记评审结果：本项目这一轮的结果已评审确认（按项目）。
 * 推出的完成记录不能撤回，也不让任务回到未开始。
 */

/** 一个评审项（项目）当前这一轮的情况 */
export interface ReviewItemFact {
  projectId: string;
  /** 本轮专家都已提交（或已出分）的时间 */
  scoringDoneAt: string | null;
  /** 本轮出分的时间 */
  scoredAt: string | null;
  /** 本轮评审确认的时间 */
  confirmedAt: string | null;
  /** 排进的评审会（日程没有取消）最早发出通知的时间 */
  noticedAt?: string | null;
}

/** 一个评审任务的评审事实 */
export interface ReviewTaskFacts {
  taskId: string;
  reviewId: string;
  /** 分派专家的时间 */
  expertsAssignedAt: string | null;
  /** 评审基线确认的时间（确认的是当前修订） */
  rubricConfirmedAt: string | null;
  /** 开评的时间 */
  openedAt: string | null;
  items: readonly ReviewItemFact[];
}

/** 由评审推出完成情况的元任务模板 */
export const REVIEW_DERIVED_META_CODES = [
  'SELECT_REVIEW_MODEL',
  'SCHEDULE_NOTICE',
  'SELECT_EXPERTS',
  'CONFIRM_RUBRIC',
  'ENTER_OBJECTIVE_DATA',
  'EXPERT_SCORING',
  'SCORE_SUMMARY',
  'RECORD_REVIEW_RESULT',
] as const;

const DERIVED = new Set<string>(REVIEW_DERIVED_META_CODES);

/** 元任务的完成是不是由评审推出 */
export const isReviewDerivedMeta = (
  task: Pick<Task, 'taskKind'>,
  meta: Pick<MetaTask, 'templateCode'>,
) => task.taskKind === 'REVIEW' && !!meta.templateCode && DERIVED.has(meta.templateCode);

const latest = (values: readonly (string | null)[]): string | null =>
  values.some((v) => !v)
    ? null
    : values.reduce<string | null>((a, b) => (a && b && a > b ? a : b), null);

/**
 * 推出评审任务里的元任务完成记录。参加的项目取任务里没有移出的项目；
 * 没有参加项目的评审，出分与意见汇总不算完成。
 */
export function deriveReviewProgress(params: {
  task: Task;
  metaTasks: readonly MetaTask[];
  facts: ReviewTaskFacts | undefined;
  activeProjectIds: readonly string[];
}): MetaTaskProgress[] {
  const { task, metaTasks, facts, activeProjectIds } = params;
  const out: MetaTaskProgress[] = [];
  const add = (meta: MetaTask, projectId: string | null, at: string | null) => {
    if (!at) return;
    out.push({
      id: `derived:${meta.id}:${projectId ?? ''}`,
      metaTaskId: meta.id,
      projectId,
      completedAt: at,
      completedBy: null,
      note: null,
      derived: true,
    });
  };
  const items = new Map((facts?.items ?? []).map((i) => [i.projectId, i]));
  const active = activeProjectIds.filter((id) => items.has(id));
  for (const meta of metaTasks) {
    if (meta.taskId !== task.id || !isReviewDerivedMeta(task, meta)) continue;
    switch (meta.templateCode) {
      case 'SELECT_REVIEW_MODEL':
        add(meta, null, task.reviewModelId ? task.createdAt : null);
        break;
      case 'SCHEDULE_NOTICE':
        for (const pid of active) add(meta, pid, items.get(pid)!.noticedAt ?? null);
        break;
      case 'SELECT_EXPERTS':
        add(meta, null, facts?.expertsAssignedAt ?? null);
        break;
      case 'CONFIRM_RUBRIC':
        add(meta, null, facts?.rubricConfirmedAt ?? null);
        break;
      case 'ENTER_OBJECTIVE_DATA':
        add(meta, null, facts?.openedAt ?? null);
        break;
      case 'EXPERT_SCORING':
        for (const pid of active) add(meta, pid, items.get(pid)!.scoringDoneAt);
        break;
      case 'SCORE_SUMMARY':
        add(
          meta,
          null,
          active.length > 0 ? latest(active.map((p) => items.get(p)!.scoredAt)) : null,
        );
        break;
      case 'RECORD_REVIEW_RESULT':
        for (const pid of active) add(meta, pid, items.get(pid)!.confirmedAt);
        break;
    }
  }
  return out;
}
