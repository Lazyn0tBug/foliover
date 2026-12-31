import type { Confirmation, ConfirmationTargetType } from '../tasks/confirmations.ts';

export interface ProjectInitiationStateRow {
  projectId: string;
  initiation: 'INITIATED' | 'NOT_INITIATED' | null;
  initiationTerminated: boolean;
}

/**
 * 任务项结论与项目终止登记（调度引擎）：落在 task_item_conclusion 与 project_termination 两张表，
 * 只增不改，更正是新增一条指向上一条的登记；评审确认与检查轮次确认由各自的执行器表自持，不经这里。
 */
export interface TaskConclusionRepository {
  insertConfirmation(confirmation: Confirmation): Promise<void>;
  /** 这些登记对象上的全部登记（含已更正的），按登记时间排好 */
  listByTargets(
    targetType: ConfirmationTargetType,
    targetIds: readonly string[],
  ): Promise<Confirmation[]>;
  /** 一个项目的全部登记，按登记时间排好 */
  listByProject(projectId: string): Promise<Confirmation[]>;
  /** 有效登记为研发中止的项目；不传 projectIds 表示全部项目 */
  listTerminatedProjectIds(projectIds?: readonly string[]): Promise<string[]>;
  /** 项目的立项确认与立项终止（退回/撤回）状态；不传 projectIds 表示全部项目 */
  listProjectInitiationStates(projectIds?: readonly string[]): Promise<ProjectInitiationStateRow[]>;
  /** 有效登记为初验测试确认通过的项目；不传 projectIds 表示全部项目 */
  listInitialTestConfirmedProjectIds(projectIds?: readonly string[]): Promise<string[]>;
  /** 同时完成成果归集确认与能力入库确认（已入库或无须入库）的已交付项目 */
  listDeliveredProjectIds(projectIds?: readonly string[]): Promise<string[]>;
}
