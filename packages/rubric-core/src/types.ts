export interface RubricItemDTO {
  itemId: string;
  title: string;
  categoryTag?: string;
  maxScore: number;
  requireCommentBelowRatio: number;
  sopAnchor: string;
}

export interface RubricDimensionDTO {
  dimensionId: string;
  title: string;
  maxScore: number;
  items: RubricItemDTO[];
}

export interface ScoringRuleDTO {
  maxRounds: number;
  roundScoreCaps: number[];
  passScore: number;
}

export interface ScoringRubricSchemaDTO {
  schemaVersion: '1.0';
  maxTotalScore: 100;
  scoreStep: number;
  requireOverallComment: boolean;
  scoringRule: ScoringRuleDTO;
  dimensions: RubricDimensionDTO[];
}

export interface SubmissionItemScoreDTO {
  itemId: string;
  score: number;
  comment: string;
}

export interface SubmissionDimensionScoreDTO {
  dimensionId: string;
  items: SubmissionItemScoreDTO[];
}

export interface SubmissionScoresDTO {
  dimensions: SubmissionDimensionScoreDTO[];
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface RubricValidationResult {
  valid: boolean;
  data?: ScoringRubricSchemaDTO;
  errors: string[];
  warnings: string[];
}

export interface SubmissionValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface RoundResultDTO {
  avgScore: number;
  finalScore: number;
  scoreCap: number;
  capped: boolean;
  passScore: number;
  passed: boolean;
}

export interface ScoringSimulationCaseInput {
  label?: string;
  roundNo: number;
  totals: number[];
}

export interface ScoringSimulationCaseResult {
  label: string;
  roundNo: number;
  totals: number[];
  scoreCap: number;
  avgScore: number;
  finalScore: number;
  capped: boolean;
  passScore: number;
  passed: boolean;
  taskResult: 'PASSED' | 'FAILED' | 'TERMINATED';
}

export interface ItemAverageDTO {
  itemId: string;
  dimensionId: string;
  title: string;
  maxScore: number;
  categoryTag?: string;
  avgScore: number;
}

export interface DimensionAverageDTO {
  dimensionId: string;
  title: string;
  maxScore: number;
  avgScore: number;
}
