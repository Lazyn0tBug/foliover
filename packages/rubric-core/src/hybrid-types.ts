export type RubricItemType = 'SCORE' | 'PASS_FAIL' | 'THRESHOLD' | 'TEXT';

export type AggregationRule =
  | 'MEAN'
  | 'UNANIMOUS_PASS'
  | 'MAJORITY_PASS'
  | 'AVG_THEN_COMPARE'
  | 'COLLECT_COMMENTS';

export type CompareOperator = '>=' | '>' | '<=' | '<' | '==';

export type EvaluationMode = 'SCORE_ONLY' | 'HYBRID' | 'GATE_ONLY';

export type ExecutionOutcome = 'PASSED' | 'FAILED_RETRYABLE' | 'FAILED_FINAL';

export interface HybridRubricItemDTO {
  itemId: string;
  title: string;
  itemType: RubricItemType;
  categoryTag?: string;
  sopAnchor: string;
  isGate?: boolean;
  isVeto?: boolean;
  requireCommentWhenFailed?: boolean;
  required?: boolean;
  aggregationRule: AggregationRule;
  majorityThresholdRatio?: number;
  maxScore?: number;
  requireCommentBelowRatio?: number;
  operator?: CompareOperator;
  targetValue?: number;
  unit?: string;
}

export interface HybridRubricDimensionDTO {
  dimensionId: string;
  title: string;
  maxScore?: number;
  items: HybridRubricItemDTO[];
}

export interface VerdictRuleDTO {
  evaluationMode: EvaluationMode;
  requireAllGateItemsPass: boolean;
  totalTargetScore?: number;
  passScore?: number;
  normalizeToTarget?: boolean;
  customSummaryNote?: string;
}

export interface RetryPolicyDTO {
  allowRetry: boolean;
  maxAttempts?: number | null;
  attemptScoreCaps?: number[];
}

export interface HybridRubricSchemaDTO {
  schemaVersion: '2.0';
  scoreStep: number;
  requireOverallComment: boolean;
  verdictRule: VerdictRuleDTO;
  defaultRetryPolicy: RetryPolicyDTO;
  dimensions: HybridRubricDimensionDTO[];
}

export interface SubmissionItemResponseDTO {
  itemId: string;
  scoreValue?: number;
  passedValue?: boolean;
  metricValue?: number;
  comment: string;
}

export interface SubmissionResponsesDTO {
  items: SubmissionItemResponseDTO[];
}

export interface HybridRubricValidationResult {
  valid: boolean;
  data?: HybridRubricSchemaDTO;
  errors: string[];
  warnings: string[];
}

export interface HybridSubmissionInput {
  expertId?: string;
  responses: SubmissionResponsesDTO;
  overallComment?: string;
}

export interface HybridItemCommentSummaryDTO {
  expertId?: string;
  valueSummary: string;
  comment: string;
}

export interface HybridItemEvaluationDTO {
  itemId: string;
  dimensionId: string;
  title: string;
  itemType: RubricItemType;
  aggregationRule: AggregationRule;
  isGate: boolean;
  isVeto: boolean;
  passed: boolean | null;
  avgScore?: number;
  maxScore?: number;
  avgMetricValue?: number;
  operator?: CompareOperator;
  targetValue?: number;
  unit?: string;
  passCount?: number;
  failCount?: number;
  totalResponses: number;
  comments: HybridItemCommentSummaryDTO[];
}

export interface HybridDimensionAverageDTO {
  dimensionId: string;
  title: string;
  maxScore?: number;
  avgScore?: number;
}

export interface HybridVerdictResultDTO {
  outcome: ExecutionOutcome;
  passed: boolean;
  gatePassed: boolean;
  scorePassed: boolean;
  rawScoreSum: number | null;
  rawMaxScoreSum: number | null;
  normalizedScore: number | null;
  scoreCap: number | null;
  finalScore: number | null;
  capped: boolean;
  passScore: number | null;
  failedGateItemIds: string[];
  items: HybridItemEvaluationDTO[];
  dimensionAverages: HybridDimensionAverageDTO[];
}

export interface HybridSimulationCaseInput {
  label?: string;
  depth?: number;
  activeAttemptCap?: number | null;
  submissions: HybridSubmissionInput[];
}

export interface HybridSimulationCaseResult {
  label: string;
  depth: number;
  verdict: HybridVerdictResultDTO;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface SubmissionValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}
