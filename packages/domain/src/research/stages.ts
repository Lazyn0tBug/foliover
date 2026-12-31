/**
 * 研发管理的五个环节与项目的当前环节、结局（DOC-01 §2、DOC-02 §4.1、§7.1）。
 *
 * 环节固定为立项、日常管理、初验、终验、交付，不由业务管理员维护；项目的当前环节与结局都由
 * 登记推出，不手工设置。评审确认与研发中止已经登记；立项确认、初验测试确认、成果归集与能力入库
 * 的确认登记尚未落地，现在由确认过的评审结果代为推出（projectRecordFromReviewItems）。
 * 研发中止不由评审结果推出：业务管理员按评审意见与规则判断后在项目上登记。
 */
import { DomainError } from '../common/errors.ts';
import type { ActivityStatus } from './types.ts';

export type StageCode =
  | 'INITIATION'
  | 'DAILY'
  | 'INITIAL_ACCEPTANCE'
  | 'FINAL_ACCEPTANCE'
  | 'DELIVERY';

export interface Stage {
  stageCode: StageCode;
  name: string;
  sortOrder: number;
}

/** 五个环节，按先后顺序。 */
export const STAGES: readonly Stage[] = [
  { stageCode: 'INITIATION', name: '立项', sortOrder: 1 },
  { stageCode: 'DAILY', name: '日常管理', sortOrder: 2 },
  { stageCode: 'INITIAL_ACCEPTANCE', name: '初验', sortOrder: 3 },
  { stageCode: 'FINAL_ACCEPTANCE', name: '终验', sortOrder: 4 },
  { stageCode: 'DELIVERY', name: '交付', sortOrder: 5 },
];

const STAGE_BY_CODE = new Map(STAGES.map((s) => [s.stageCode, s]));

export function isStageCode(value: unknown): value is StageCode {
  return typeof value === 'string' && STAGE_BY_CODE.has(value as StageCode);
}

/** 按编码取环节；编码不是五个环节之一时返回 undefined。 */
export function findStage(code: string | null | undefined): Stage | undefined {
  return code ? STAGE_BY_CODE.get(code.trim().toUpperCase() as StageCode) : undefined;
}

/** 按编码取环节；不认识时抛出 VALIDATION_ERROR。 */
export function requireStage(code: string | null | undefined): Stage {
  const stage = findStage(code);
  if (!stage) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `环节编码 ${code ?? ''} 不存在；环节固定为立项、日常管理、初验、终验、交付`,
    );
  }
  return stage;
}

export type ProjectOutcome = 'ONGOING' | 'DELIVERED' | 'NOT_INITIATED' | 'TERMINATED';

export const PROJECT_OUTCOME_LABELS: Record<ProjectOutcome, string> = {
  ONGOING: '进行中',
  DELIVERED: '已交付',
  NOT_INITIATED: '未立项',
  TERMINATED: '研发中止',
};

/** 推出项目环节与结局所需的登记 */
export interface ProjectRecord {
  /** 立项确认的登记：已立项、未立项，或尚未登记 */
  initiation: 'INITIATED' | 'NOT_INITIATED' | null;
  /** 立项终止：业务管理员退回或项目人员撤回，记在立项任务上（尚未实施）；评审结果不终止立项 */
  initiationTerminated: boolean;
  /** 研发中止：业务管理员在项目上登记；评审结果不中止研发 */
  researchTerminated: boolean;
  /** 系统设计评审通过并确认 */
  systemDesignPassed: boolean;
  initialTestConfirmed: boolean;
  initialReviewConfirmed: boolean;
  finalReviewConfirmed: boolean;
  /** 成果归集确认已完成（与能力入库解耦） */
  deliveryCompleted: boolean;
}

/** 项目的结局：研发中止优先，其次未立项，再次已交付，否则进行中。 */
export function projectOutcome(r: ProjectRecord): ProjectOutcome {
  if (r.researchTerminated) return 'TERMINATED';
  if (r.initiationTerminated || r.initiation === 'NOT_INITIATED') return 'NOT_INITIATED';
  if (r.deliveryCompleted) return 'DELIVERED';
  return 'ONGOING';
}

/** 项目当前的环节：五个环节依次进行；结局不是进行中时没有当前环节。 */
export function currentStage(r: ProjectRecord): StageCode | null {
  if (projectOutcome(r) !== 'ONGOING') return null;
  if (r.initiation !== 'INITIATED') return 'INITIATION';
  if (!r.systemDesignPassed) return 'DAILY';
  if (!(r.initialTestConfirmed && r.initialReviewConfirmed)) return 'INITIAL_ACCEPTANCE';
  if (!r.finalReviewConfirmed) return 'FINAL_ACCEPTANCE';
  return 'DELIVERY';
}

/** 评审项确认过的结果，按所属评审的环节 */
export interface StageReviewItemResult {
  stageCode: StageCode;
  status: ActivityStatus;
  /** 建议性评审的评审项：不决定环节与结局 */
  advisory?: boolean;
}

/**
 * 由决定性评审确认过的结果推出登记（建议性评审不计入），研发中止取项目上的登记：
 * - 立项环节的评审项确认通过即已立项（立项确认落地前的代用）；没有通过不终止立项，终止立项由立项
 *   任务上的退回或撤回决定；
 * - 日常管理环节的评审项（系统设计评审）确认通过即系统设计通过；
 * - 初验环节的评审项确认通过即初验评审已确认，初验测试确认落地前一并视为已确认；终验同理；
 * - 评审项次数用尽不改变结局，项目停在该环节；
 * - 交付（成果归集与能力入库）尚未实施，不会完成。
 * 同一环节只要有一个评审项确认通过就算通过。
 */
export function projectRecordFromReviewItems(
  items: readonly StageReviewItemResult[],
  registered: {
    researchTerminated?: boolean;
    initiation?: 'INITIATED' | 'NOT_INITIATED' | null;
    initiationTerminated?: boolean;
    initialTestConfirmed?: boolean;
    deliveryCompleted?: boolean;
  } = {},
): ProjectRecord {
  const passed = new Set<StageCode>();
  for (const it of items) {
    if (!it.advisory && it.status === 'PASSED') passed.add(it.stageCode);
  }
  return {
    initiation: registered.initiation ?? null,
    initiationTerminated: registered.initiationTerminated === true,
    researchTerminated: registered.researchTerminated === true,
    systemDesignPassed: passed.has('DAILY'),
    initialTestConfirmed: registered.initialTestConfirmed === true,
    initialReviewConfirmed: passed.has('INITIAL_ACCEPTANCE'),
    finalReviewConfirmed: passed.has('FINAL_ACCEPTANCE'),
    deliveryCompleted: registered.deliveryCompleted === true,
  };
}

/** 项目的进展：当前环节与结局，以及列表上显示的一个名称。 */
export interface ProjectProgress {
  /** 当前环节；结局不是进行中时为 null */
  stageCode: StageCode | null;
  outcome: ProjectOutcome;
  /** 进行中时为当前环节的名称，否则为结局的名称 */
  label: string;
}

export function projectProgressOf(r: ProjectRecord): ProjectProgress {
  const outcome = projectOutcome(r);
  const stageCode = currentStage(r);
  const label =
    outcome === 'ONGOING' && stageCode
      ? STAGE_BY_CODE.get(stageCode)!.name
      : PROJECT_OUTCOME_LABELS[outcome];
  return { stageCode, outcome, label };
}

export interface ProjectStageExplanation {
  stageCode: StageCode | null;
  outcome: ProjectOutcome;
  label: string;
  reason: string;
  nextGate: string | null;
}

/** 解释项目当前环节或结局的推出依据与下一步关口，供前端与语义读模型直接展示。 */
export function explainProjectStage(r: ProjectRecord): ProjectStageExplanation {
  const progress = projectProgressOf(r);
  if (progress.outcome === 'TERMINATED') {
    return {
      ...progress,
      reason: '业务管理员已登记研发中止（不可撤销）',
      nextGate: null,
    };
  }
  if (progress.outcome === 'NOT_INITIATED') {
    return {
      ...progress,
      reason: r.initiationTerminated ? '项目在立项阶段已退回或撤回' : '立项确认结果为未立项',
      nextGate: null,
    };
  }
  if (progress.outcome === 'DELIVERED') {
    return {
      ...progress,
      reason: '成果归集确认已完成，项目已交付并退出月报检查',
      nextGate: null,
    };
  }
  switch (progress.stageCode) {
    case 'INITIATION':
      return {
        ...progress,
        reason: '尚未完成立项确认（登记已立项后进入日常管理）',
        nextGate: '立项确认',
      };
    case 'DAILY':
      return {
        ...progress,
        reason: '已完成立项确认，待系统设计评审确认通过后进入初验',
        nextGate: '系统设计评审确认',
      };
    case 'INITIAL_ACCEPTANCE': {
      const missing: string[] = [];
      if (!r.initialTestConfirmed) missing.push('初验测试确认');
      if (!r.initialReviewConfirmed) missing.push('初验评审确认');
      return {
        ...progress,
        reason: `系统设计评审已通过，待完成${missing.join('与')}后进入终验`,
        nextGate: missing.join(' + '),
      };
    }
    case 'FINAL_ACCEPTANCE':
      return {
        ...progress,
        reason: '初验测试与初验评审均已确认，待终验评审确认通过后进入交付',
        nextGate: '终验评审确认',
      };
    case 'DELIVERY':
      return {
        ...progress,
        reason: '终验评审已确认通过，待完成成果归集与交付确认',
        nextGate: '交付确认',
      };
    default:
      return { ...progress, reason: '', nextGate: null };
  }
}

/** 项目列表的进展筛选：环节编码，或进行中以外的结局编码；不筛选时都算匹配。 */
export function matchesProgressFilter(progress: ProjectProgress, filter: string): boolean {
  if (!filter) return true;
  if (isStageCode(filter)) return progress.stageCode === filter;
  return progress.outcome === filter;
}
