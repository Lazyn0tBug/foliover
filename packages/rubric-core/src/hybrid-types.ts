/**
 * 评分体系 3.0（通用评分规则模型，v7）。
 *
 * 每个评估项 = 公共字段 + 一个「计分方式」对象（scoring，用 method 区分）。
 * - 来源：主观项（EXPERT_*）由每位专家填；客观项（OBJECTIVE）由录入人每次执行录入一次。
 * - 种类：计分项的得分直接加进总分；通过项不计分，任一不通过即整体不通过；意见项只收集文字。
 * - 不设权重、不做归一化：表上写多少分，该项满分就是多少，总分为各计分项直接相加。
 * - 加分项（附加题）：得分照加进总分，但满分不计入总满分，所以总分可超过满分。
 * - 唯一的分数调整是按轮次的总分上限（retryPolicy.attemptScoreCaps）。
 * - 客观项用 Excel 式公式从本项录入值算出；常用算法做成公式范本（formula-templates.ts）。
 */

export type RubricItemSource = 'SUBJECTIVE' | 'OBJECTIVE';

/** SCORE 计分项 / PASS_FAIL 通过项 / TEXT 意见项 */
export type RubricItemType = 'SCORE' | 'PASS_FAIL' | 'TEXT';

export type ExecutionOutcome = 'PASSED' | 'FAILED_RETRYABLE' | 'FAILED_FINAL';

/** 主观通过项的多人判定规则 */
export type PassVoteRule = 'UNANIMOUS' | 'MAJORITY';

// —— 主观（每位专家填）——

/** 主观计分：专家打分，主观得分 = 多位专家打分的平均 */
export interface ExpertScoreMethodDTO {
  method: 'EXPERT_SCORE';
  /** > 0，且为 scoreStep 的整数倍 */
  maxScore: number;
  /** 得分/满分低于该比例时必填说明，默认 0.8 */
  requireCommentBelowRatio?: number;
}

/** 主观通过：专家判断通过/不通过，全票或多数 */
export interface ExpertPassMethodDTO {
  method: 'EXPERT_PASS';
  voteRule: PassVoteRule;
  /** MAJORITY 时生效，通过票占比需达到该比例，默认 0.5001（过半） */
  majorityRatio?: number;
  /** 判不通过时是否必须写说明，默认是 */
  requireCommentWhenFailed?: boolean;
}

/** 主观意见：只收文字，必填 */
export interface ExpertCommentMethodDTO {
  method: 'EXPERT_COMMENT';
}

// —— 客观（每个执行节点录入一次）——

export type ObjectiveInputType = 'NUMBER' | 'BOOLEAN';

export interface ObjectiveInputDTO {
  /** 公式中引用的名称，中文或英文，不得与函数名、TRUE/FALSE、“满分”重名 */
  name: string;
  type: ObjectiveInputType;
  /** 录入表上的显示文字，缺省用 name */
  label?: string;
  /** 如 "%"、"ms"、"项" */
  unit?: string;
}

export type FormulaTemplateKind =
  | 'RULE_TIERS'
  | 'RATIO_SCORE'
  | 'DEDUCTION'
  | 'COUNT_SCORE'
  | 'BOOL_SCORE'
  | 'COMPARE_PASS'
  | 'BOOL_PASS';

export interface FormulaTemplateRefDTO {
  kind: FormulaTemplateKind;
  params: Record<string, unknown>;
}

export interface ObjectiveMethodDTO {
  method: 'OBJECTIVE';
  /** 客观项只能是计分项或通过项 */
  kind: 'SCORE' | 'PASS_FAIL';
  /** kind = 'SCORE' 时必填 */
  maxScore?: number;
  /** 1~5 个，名称在本项内唯一 */
  inputs: ObjectiveInputDTO[];
  /** Excel 式公式，可引用本项录入值名与“满分”；SCORE 结果为数值，PASS_FAIL 结果为真假 */
  formula: string;
  /** 由范本生成时记录，编辑台据此回填；计算只认 formula */
  template?: FormulaTemplateRefDTO;
}

export type ScoringMethodDTO =
  | ExpertScoreMethodDTO
  | ExpertPassMethodDTO
  | ExpertCommentMethodDTO
  | ObjectiveMethodDTO;

export type ScoringMethodType = ScoringMethodDTO['method'];

export interface HybridRubricItemDTO {
  /** 全表唯一 /^[a-z0-9_]+$/ */
  itemId: string;
  title: string;
  categoryTag?: string;
  sopAnchor: string;
  /** 加分项（附加题）：只允许在计分项上；满分不计入总满分 */
  bonus?: boolean;
  scoring: ScoringMethodDTO;
}
export type RubricItemDTO = HybridRubricItemDTO;

export interface HybridRubricDimensionDTO {
  dimensionId: string;
  title: string;
  /** 维度内非加分计分项满分之和（校验时自动算出） */
  maxScore?: number;
  items: HybridRubricItemDTO[];
}
export type RubricDimensionDTO = HybridRubricDimensionDTO;

export interface VerdictRuleDTO {
  /** 及格线：与含加分的总分（经轮次上限后）比较；没有计分项时不得设置 */
  passScore?: number;
  customSummaryNote?: string;
}

export interface RetryPolicyDTO {
  allowRetry: boolean;
  maxAttempts?: number | null;
  attemptScoreCaps?: number[];
}

export interface HybridRubricSchemaDTO {
  schemaVersion: '3.0';
  /** 主观计分项的打分步长 */
  scoreStep: number;
  requireOverallComment: boolean;
  verdictRule: VerdictRuleDTO;
  defaultRetryPolicy: RetryPolicyDTO;
  dimensions: HybridRubricDimensionDTO[];
}

export interface HybridRubricValidationResult {
  valid: boolean;
  data?: HybridRubricSchemaDTO;
  errors: string[];
  warnings: string[];
}

// —— 评分记录（v7）——

/** 一个评估项的评分：计分项填 score，通过项填 passed，意见项只有 comment */
export interface ItemScoreDTO {
  itemId: string;
  score?: number;
  passed?: boolean;
  comment: string;
}

/** 专家评分：提交（及出分前重新提交）时整份写入，只含主观项 */
export interface ExpertScoreDTO {
  items: ItemScoreDTO[];
  overallComment: string;
}

export interface PassVotesDTO {
  passed: number;
  total: number;
}

/** 总体评分中的一项 */
export interface OverallItemScoreDTO extends ItemScoreDTO {
  source: RubricItemSource;
  itemType: RubricItemType;
  bonus?: boolean;
  /** 计分项满分 */
  maxScore?: number;
  /** 主观通过项的票数 */
  votes?: PassVotesDTO;
  /** 客观项的录入值（抄自录入记录） */
  inputs?: Record<string, number | boolean>;
}

/** 总体评分：出分时写入一次，含全部评估项 */
export interface OverallScoreDTO {
  items: OverallItemScoreDTO[];
  /** 主观计分项（不含加分项）之和 */
  subjectiveScore: number;
  /** 客观计分项（不含加分项）之和 */
  objectiveScore: number;
  /** 加分项之和 */
  bonusScore: number;
  /** 三者之和，封顶前；没有计分项时为 null */
  totalScore: number | null;
  /** 总满分 = 非加分计分项满分之和；没有计分项时为 null */
  maxScoreSum: number | null;
  /** 本轮总分上限；不封顶为 null */
  scoreCap: number | null;
  /** 按轮次上限截断后；没有计分项时为 null */
  finalScore: number | null;
  capped: boolean;
  passScore: number | null;
  /** 未通过的通过项 */
  failedPassItemIds: string[];
  outcome: ExecutionOutcome;
  /** 参与汇总的专家人数 */
  expertCount: number;
}

// —— 客观数据（v7）——

/** 录入人对一个客观项的录入 */
export interface ObjectiveValueDTO {
  itemId: string;
  inputs: Record<string, number | boolean>;
  comment?: string;
}

export interface ObjectiveValuesDTO {
  values: ObjectiveValueDTO[];
}

export interface ObjectiveResultDTO {
  score?: number;
  passed?: boolean;
}

/** 录入保存时算出并存下的结果；出分时直接抄录，不重算 */
export interface StoredObjectiveValueDTO extends ObjectiveValueDTO {
  result: ObjectiveResultDTO;
}

// —— 试算与校验 ——

export interface HybridSimulationCaseInput {
  label?: string;
  depth?: number;
  activeAttemptCap?: number | null;
  expertScores: ExpertScoreDTO[];
  objectiveValues?: ObjectiveValueDTO[];
}

export interface HybridSimulationCaseResult {
  label: string;
  depth: number;
  verdict: OverallScoreDTO;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface SubmissionValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

// —— 评估项的来源与种类（由计分方式推出）——

export function itemSource(item: Pick<HybridRubricItemDTO, 'scoring'>): RubricItemSource {
  return item.scoring.method === 'OBJECTIVE' ? 'OBJECTIVE' : 'SUBJECTIVE';
}

export function itemType(item: Pick<HybridRubricItemDTO, 'scoring'>): RubricItemType {
  switch (item.scoring.method) {
    case 'EXPERT_SCORE':
      return 'SCORE';
    case 'EXPERT_PASS':
      return 'PASS_FAIL';
    case 'EXPERT_COMMENT':
      return 'TEXT';
    case 'OBJECTIVE':
      return item.scoring.kind;
  }
}

/** 计分项满分；非计分项为 undefined */
export function itemMaxScore(item: Pick<HybridRubricItemDTO, 'scoring'>): number | undefined {
  const s = item.scoring;
  if (s.method === 'EXPERT_SCORE') return s.maxScore;
  if (s.method === 'OBJECTIVE' && s.kind === 'SCORE') return s.maxScore;
  return undefined;
}

export function flattenItems(schema: Pick<HybridRubricSchemaDTO, 'dimensions'>) {
  return schema.dimensions.flatMap((d) => d.items.map((item) => ({ dimension: d, item })));
}
