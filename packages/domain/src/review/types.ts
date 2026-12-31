import type { StageCode } from '../research/stages.ts';
import type {
  ExecutionOutcome,
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  OverallScoreDTO,
} from '../../../rubric-core/src/hybrid-types.ts';
import type { MaterialRef } from '../research/types.ts';
import type { ConfirmationBasis, ConfirmationMaterialRef } from '../tasks/confirmations.ts';
import type { DispatchParams } from './assignments/types.ts';
import type { ReviewRule } from './review-rules.ts';

export type ExecutionLifecycleStatus = 'PREPARING' | 'SCORING' | 'COMPLETED';

export type ExecutionAssignMode = 'MANUAL' | 'SUGGESTED' | 'CARRY_OVER' | 'REPLACEMENT' | 'TASK';

export type RubricSourceType = 'MANUAL' | 'EXCEL_AI_COMPILED' | 'CLONE';

/** 基线种类：评分模型的初始基线，或某个评审的评审基线。 */
export type RubricBaselineKind = 'INITIAL' | 'REVIEW';

/**
 * 评分模型：一行一个，只有编码与名称；内容都在基线里。
 * boundReviewId 不为空表示由该评审导入、尚绑定在该评审上（绑定期间初始基线只读，评审确认时同步过来）。
 */
export interface RubricModel {
  id: string;
  code: string;
  name: string;
  boundReviewId: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * 评分模型的一份基线（内容）。初始基线每个评分模型一份，可一直修改；
 * 评审基线每个评审一份，评审开评前是临时基线（可改），开评时冻结（frozenAt），之后不再改动。
 * 确认以修订号为准：confirmedRevision 等于 revision 即确认有效，修改后自然失效。
 */
export interface RubricBaseline {
  id: string;
  rubricId: string;
  /** 所属评分模型的编码与名称（查询时关联带出） */
  code: string;
  name: string;
  kind: RubricBaselineKind;
  reviewId: string | null;
  frozenAt: string | null;
  revision: number;
  confirmedBy: string | null;
  confirmedAt: string | null;
  confirmedRevision: number | null;
  copiedFromBaselineId: string | null;
  sourceType: RubricSourceType;
  sourceMetaJson: Record<string, unknown>;
  schemaJson: HybridRubricSchemaDTO;
  sopMarkdown: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** 基线概要（不含内容），供目录与选用列表。评审基线附评审编码、标题与种类。 */
export type RubricBaselineSummary = Omit<
  RubricBaseline,
  'schemaJson' | 'sopMarkdown' | 'sourceMetaJson'
> & {
  reviewCode: string | null;
  reviewTitle: string | null;
  reviewKindCode: string | null;
};

export interface ReviewActivitySpec {
  activityId: string;
  /** 所用基线：评审项为本评审的评审基线 */
  rubricBaselineId?: string | null;
  updatedAt: string;
}

export interface AbortedExecutionSummary {
  abortedBeforeCompletion: true;
  items: [];
}

/** 执行节点的总体评分：正常出分为 OverallScoreDTO；筹备中作废的（以及从前打分中中止的）只留这个标记。 */
export type ExecutionOverallScore = OverallScoreDTO | AbortedExecutionSummary;

/** 判断总体评分是否为正常出分的结果（不是未出分即作废的标记）。 */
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
  rubricBaselineId?: string | null;
  rubricSnapshot: HybridRubricSchemaDTO;
  sopSnapshot: string;
  materialsSnapshot: MaterialRef[];
  scoreCap?: number | null;
  submittedExpertCount?: number | null;
  /** 总分（含加分，封顶前）；只有计分项的评审才有。 */
  totalScore?: number | null;
  finalScore?: number | null;
  isCapped?: boolean | null;
  /** 总体评分，出分时一次写入。 */
  overallScore?: ExecutionOverallScore | null;
  summaryComment?: string | null;
  completedBy?: string | null;
  completedAt?: string | null;
  confirmBasis?: ConfirmationBasis | null;
  confirmMaterials?: ConfirmationMaterialRef[];
  confirmNote?: string | null;
  confirmedBy?: string | null;
  confirmedAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * 执行节点的概要：不含评分模型、SOP 与材料三份快照。
 * 只看状态、轮次与分数的地方（任务列表、评审详情）用它，免得每个节点都读出并解析整份快照。
 */
export type ReviewExecutionSummary = Omit<
  ReviewExecution,
  'rubricSnapshot' | 'sopSnapshot' | 'materialsSnapshot'
>;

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

/** 专家打分的提交方式：在线打分，或线下统一打分表上传读回。 */
export type SubmissionMode = 'ONLINE' | 'UPLOAD';

/** 线下上传的统一打分表文件信息（内容寻址保存，多专家共用同一份表时磁盘只存一份）。 */
export interface ScoreSheetFileRef {
  fileName: string;
  fileSize: number;
  checksum: string;
  storageUri: string;
  uploadedBy: string;
  uploadedAt: string;
}

/** 一位专家对一个执行节点的评分（提交时写入，出分前重新提交整份覆盖）。 */
export interface ExecutionSubmission {
  id: string;
  executionId: string;
  expertId: string;
  /** 专家评分，只含主观项。 */
  score: ExpertScoreDTO;
  overallComment: string;
  /** 提交方式：ONLINE 或 UPLOAD */
  mode: SubmissionMode;
  /** 线下上传打分表时的原表信息；在线打分为 null */
  sheetFile: ScoreSheetFileRef | null;
  /** 最近一次提交时间。 */
  submittedAt: string;
}

/**
 * 一个客观项在一个执行节点上的录入：应完成、已完成，或「/」（不适用）。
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
 * 评审种类：评审类的任务模板，供新建评审选用。环节由模板所在的环节推出，
 * 默认评审模型与评分模型取自模板（评审选用二者另行实施）。
 */
export interface ReviewKind {
  kindCode: string;
  name: string;
  stageCode: StageCode;
  /** 在任务树中的顺序，从 1 起 */
  sortOrder: number;
  isActive: boolean;
  defaultReviewModelId: string | null;
  defaultRubricId: string | null;
}

/** 跨项目评审的状态。任一评审项开评后进入进行中；全部评审项进入终态后由业务管理员关闭。 */
export type ReviewStatus = 'PLANNING' | 'IN_PROGRESS' | 'CLOSED';

/**
 * 一次评审（如“26 年第一批立项评审”）。属于一个评审种类与环节，
 * 评分模型只在评审层选用：评审有自己的一份评审基线（rubric_baseline.review_id），评审内所有评审项共用；
 * 每个项目在评审内有一个评审项。评审选用评审模型，次数与各次分数上限等按评审规则（review-rules.ts）。
 */
export interface Review {
  id: string;
  reviewCode: string;
  title: string;
  kindCode: string;
  stageCode: string;
  /** 所属的评审任务：一个评审任务对应一个评审，项目集由任务而来；升级前没有项目集可接的为空 */
  taskId: string | null;
  /** 派生来源评审，只作记录与展示 */
  derivedFromReviewId: string | null;
  /** 所选的评审模型，与评审任务的评审模型同步；开评后不能改选 */
  reviewModelId: string | null;
  /** 第一次开评时记下的评审规则；开评前为 null，按所选评审模型的当前内容 */
  reviewRule: ReviewRule | null;
  /** 专家组评审选用的专家组；为空时从全部在库专家中选择 */
  expertGroupId: string | null;
  /** 各项目通用的材料说明；项目自己的材料仍记在评审项上。 */
  materials: MaterialRef[];
  status: ReviewStatus;
  /** 最近一次确认的分派参数；项目集加入新项目后重新分派时带出。 */
  dispatchParams: DispatchParams | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
