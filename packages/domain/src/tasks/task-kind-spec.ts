import type { CheckKind, TaskKind } from './task-templates.ts';

/**
 * 任务种类结构能力规格（DOC-02 §2、§4.2）：
 * 统一声明五种任务种类在任务树、元任务、模型绑定与登记项上的结构能力，
 * 避免领域层与应用层散落大量 `if (taskKind === ...)` 硬编码分支。
 */
export interface TaskKindSpec {
  /** 是否为结构固定容器（研发管理、环节）：不拆分任务项、无直接元任务、无前置任务、不可停用 */
  readonly isContainer: boolean;
  /** 元任务是否分准备/实施/确认三段（评审、检查） */
  readonly phasedMetaTasks: boolean;
  /** 是否绑定评审模型与评分模型（评审） */
  readonly supportsRubric: boolean;
  /** 是否可沿用通用流程（评审） */
  readonly supportsCommonFlow: boolean;
  /** 是否支持检查种类（检查） */
  readonly supportsCheckKind: boolean;
  /** 是否支持结构化结论登记项（线下事务） */
  readonly supportsConfirmOptions: boolean;
  /** 是否支持环节结束点配置（环节） */
  readonly supportsExitTasks: boolean;
}

export const TASK_KIND_SPEC: Readonly<Record<TaskKind, TaskKindSpec>> = {
  MANAGEMENT: {
    isContainer: true,
    phasedMetaTasks: false,
    supportsRubric: false,
    supportsCommonFlow: false,
    supportsCheckKind: false,
    supportsConfirmOptions: false,
    supportsExitTasks: false,
  },
  STAGE: {
    isContainer: true,
    phasedMetaTasks: false,
    supportsRubric: false,
    supportsCommonFlow: false,
    supportsCheckKind: false,
    supportsConfirmOptions: false,
    supportsExitTasks: true,
  },
  REVIEW: {
    isContainer: false,
    phasedMetaTasks: true,
    supportsRubric: true,
    supportsCommonFlow: true,
    supportsCheckKind: false,
    supportsConfirmOptions: false,
    supportsExitTasks: false,
  },
  CHECK: {
    isContainer: false,
    phasedMetaTasks: true,
    supportsRubric: false,
    supportsCommonFlow: false,
    supportsCheckKind: true,
    supportsConfirmOptions: false,
    supportsExitTasks: false,
  },
  AFFAIR: {
    isContainer: false,
    phasedMetaTasks: false,
    supportsRubric: false,
    supportsCommonFlow: false,
    supportsCheckKind: false,
    supportsConfirmOptions: true,
    supportsExitTasks: false,
  },
};

export function taskKindSpec(kind: TaskKind): TaskKindSpec {
  return TASK_KIND_SPEC[kind];
}

/** 该任务种类是否必须挂在某个环节之下（评审，以及除月报检查外的检查任务） */
export function requiresStageParent(kind: TaskKind, checkKind: CheckKind | null): boolean {
  return kind === 'REVIEW' || (kind === 'CHECK' && checkKind !== 'MONTHLY');
}

/** 具名特殊线下事务模板编码（集中收敛，避免应用层四处写死字符串） */
export const SPECIAL_AFFAIR_TEMPLATES = {
  INCOME_AUDIT: 'INCOME_AUDIT',
  OUTCOME_COLLECTION: 'OUTCOME_COLLECTION',
} as const;

export function isIncomeAuditTask(t: { taskKind: TaskKind; templateCode: string }): boolean {
  return t.taskKind === 'AFFAIR' && t.templateCode === SPECIAL_AFFAIR_TEMPLATES.INCOME_AUDIT;
}

export function isOutcomeCollectionTask(t: { taskKind: TaskKind; templateCode: string }): boolean {
  return t.taskKind === 'AFFAIR' && t.templateCode === SPECIAL_AFFAIR_TEMPLATES.OUTCOME_COLLECTION;
}
