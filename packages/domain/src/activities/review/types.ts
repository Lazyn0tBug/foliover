import type {
  ExecutionOutcome,
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  OverallScoreDTO,
  RetryPolicyDTO,
} from '../../../../rubric-core/src/hybrid-types.ts';
import type { MaterialRef } from '../../skeleton/types.ts';
import type { DispatchParams } from '../../tasks/types.ts';

export type ExecutionLifecycleStatus = 'PREPARING' | 'SCORING' | 'COMPLETED';

export type ExecutionAssignMode = 'MANUAL' | 'SUGGESTED' | 'CARRY_OVER' | 'REPLACEMENT' | 'TASK';

export type RubricStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export type RubricSourceType = 'MANUAL' | 'EXCEL_AI_COMPILED' | 'CLONE';

export interface RubricRecord {
  id: string;
  code: string;
  name: string;
  version: string;
  status: RubricStatus;
  sourceType: RubricSourceType;
  sourceMetaJson: Record<string, unknown>;
  revision: number;
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  createdBy: string;
  publishedBy?: string | null;
  publishedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewActivitySpec {
  activityId: string;
  rubricId?: string | null;
  retryPolicy: RetryPolicyDTO;
  updatedAt: string;
}

export interface AbortedExecutionSummary {
  abortedBeforeCompletion: true;
  items: [];
}

/** 执行节点的总体评分：正常出分为 OverallScoreDTO；开评前或打分中中止时只留中止标记。 */
export type ExecutionOverallScore = OverallScoreDTO | AbortedExecutionSummary;

/** 判断总体评分是否为正常出分的结果（不是中止标记）。 */
export function isOverallScore(
  value: ExecutionOverallScore | null | undefined,
): value is OverallScoreDTO {
  return !!value && !('abortedBeforeCompletion' in value);
}

export interface ReviewExecution {
  id: string;
  activityId: string;
  parentExecutionId: string | null;
  depth: number;
  sequenceNo: number;
  lifecycleStatus: ExecutionLifecycleStatus;
  outcome: ExecutionOutcome | null;
  isRevoked: boolean;
  revokeReason?: string | null;
  revokedBy?: string | null;
  revokedAt?: string | null;
  rubricId?: string | null;
  rubricSnapshot: HybridRubricSchemaDTO;
  sopSnapshot: string;
  materialsSnapshot: MaterialRef[];
  scoreCap?: number | null;
  submittedExpertCount?: number | null;
  /** v7：总分（含加分，封顶前）；只有计分项的评审才有。 */
  totalScore?: number | null;
  finalScore?: number | null;
  isCapped?: boolean | null;
  /** v7：总体评分，出分时一次写入。 */
  overallScore?: ExecutionOverallScore | null;
  summaryComment?: string | null;
  completedBy?: string | null;
  completedAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExecutionExpertAssignment {
  id: string;
  executionId: string;
  userId: string;
  assignMode: ExecutionAssignMode;
  status: 'ASSIGNED' | 'REPLACED';
  replacedByUserId?: string | null;
  replaceReason?: string | null;
  assignedBy: string;
  assignedAt: string;
}

/** v7：一位专家对一个执行节点的评分（提交时写入，出分前重新提交整份覆盖）。 */
export interface ExecutionSubmission {
  id: string;
  executionId: string;
  expertId: string;
  /** 专家评分，只含主观项。 */
  score: ExpertScoreDTO;
  overallComment: string;
  /** 最近一次提交时间。 */
  submittedAt: string;
}

/**
 * v7.2：一个客观项在一个执行节点上的录入：应完成、已完成，或「/」（不适用）。
 * 已录完（填「/」或两个个数都有）的行在保存时按公式算出结果；只填了一个个数的行没有结果。
 */
export interface ExecutionObjectiveValue {
  executionId: string;
  itemId: string;
  notApplicable: boolean;
  target: number | null;
  actual: number | null;
  resultScore: number | null;
  resultPassed: boolean | null;
  comment: string;
  enteredBy: string;
  /** 录入人姓名（查询时关联带出） */
  enteredByName?: string;
  enteredAt: string;
}

/** 写入一行客观数据；不给 enteredAt 时取当前时间（带出时沿用原录入人与时间） */
export type ExecutionObjectiveRowInput = Omit<
  ExecutionObjectiveValue,
  'executionId' | 'enteredByName' | 'enteredAt'
> & { enteredAt?: string };

/**
 * v6：评审种类。长期存在、可新增修改停用的评审类别（如“初验评审”），绑定一个研发阶段，
 * 带出默认评分体系与再评约定。新建评审时从种类取默认值，组织者可在该次评审中改用其他评分体系。
 */
export interface ReviewKind {
  kindCode: string;
  name: string;
  stageCode: string;
  defaultRubricId?: string | null;
  defaultRetryPolicy: RetryPolicyDTO;
  /** 评审进行中可否加入新项目；默认仅立项评审为是。 */
  allowLateJoin: boolean;
  sortOrder: number;
  isActive: boolean;
  revision: number;
}

/** v6：跨项目评审的状态。任一评审项开评后进入进行中；全部评审项进入终态后由业务管理员关闭。 */
export type ReviewStatus = 'PLANNING' | 'IN_PROGRESS' | 'CLOSED';

/**
 * v6：一次评审（如“26 年第一批立项评审”）。属于一个评审种类与研发阶段，
 * 评分体系与再评约定只在评审层设置，评审内所有评审项共用；每个项目在评审内有一个评审项。
 */
export interface Review {
  id: string;
  reviewCode: string;
  title: string;
  kindCode: string;
  stageCode: string;
  rubricId: string | null;
  retryPolicy: RetryPolicyDTO;
  /** 各项目通用的材料说明；项目自己的材料仍记在评审项上。 */
  materials: MaterialRef[];
  status: ReviewStatus;
  /** 最近一次确认的分派参数；中途加入项目后重新分派时带出。 */
  dispatchParams: DispatchParams | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
