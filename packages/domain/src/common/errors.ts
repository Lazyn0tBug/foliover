export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'MUST_CHANGE_PASSWORD'
  | 'FORBIDDEN_ROLE'
  | 'SCORING_IN_PROGRESS'
  | 'RESULT_NOT_CONFIRMED'
  | 'NOT_FOUND'
  | 'INVALID_STATE_TRANSITION'
  | 'NODE_NOT_READY'
  | 'MAX_ROUNDS_REACHED'
  | 'RETRY_NOT_ALLOWED'
  | 'DEPENDENCY_NOT_SATISFIED'
  | 'EXECUTION_NOT_READY'
  | 'NOT_LEAF_EXECUTION'
  | 'NOT_ALL_SUBMITTED'
  | 'OBJECTIVE_DATA_INCOMPLETE'
  | 'VERSION_CONFLICT'
  | 'EXPERT_AVOIDANCE_CONFLICT'
  | 'AVOIDANCE_CONFLICT'
  | 'TASK_LOCKED'
  | 'REVIEW_RUBRIC_LOCKED'
  | 'REVIEW_RULE_LOCKED'
  | 'RUBRIC_IN_USE'
  | 'RUBRIC_NOT_COMPLETED'
  | 'RUBRIC_FORMULA_INVALID'
  | 'RUBRIC_NOT_CONFIRMED'
  | 'RUBRIC_BOUND_TO_REVIEW'
  | 'ACCOUNT_LOCKED'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'MODEL_GATEWAY_ERROR'
  | 'JOB_IN_PROGRESS';

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, httpStatus?: number, details?: unknown) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.httpStatus = httpStatus ?? defaultStatusForCode(code);
    this.details = details;
  }
}

function defaultStatusForCode(code: ErrorCode): number {
  switch (code) {
    case 'VALIDATION_ERROR':
      return 400;
    case 'UNAUTHORIZED':
      return 401;
    case 'MUST_CHANGE_PASSWORD':
    case 'FORBIDDEN_ROLE':
    case 'SCORING_IN_PROGRESS':
    case 'RESULT_NOT_CONFIRMED':
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'INVALID_STATE_TRANSITION':
    case 'NODE_NOT_READY':
    case 'MAX_ROUNDS_REACHED':
    case 'RETRY_NOT_ALLOWED':
    case 'DEPENDENCY_NOT_SATISFIED':
    case 'EXECUTION_NOT_READY':
    case 'NOT_LEAF_EXECUTION':
    case 'NOT_ALL_SUBMITTED':
    case 'VERSION_CONFLICT':
    case 'AVOIDANCE_CONFLICT':
    case 'TASK_LOCKED':
    case 'REVIEW_RUBRIC_LOCKED':
    case 'REVIEW_RULE_LOCKED':
    case 'RUBRIC_IN_USE':
    case 'RUBRIC_BOUND_TO_REVIEW':
    case 'JOB_IN_PROGRESS':
      return 409;
    case 'EXPERT_AVOIDANCE_CONFLICT':
    case 'OBJECTIVE_DATA_INCOMPLETE':
    case 'RUBRIC_NOT_COMPLETED':
    case 'RUBRIC_FORMULA_INVALID':
    case 'RUBRIC_NOT_CONFIRMED':
      return 422;
    case 'PAYLOAD_TOO_LARGE':
      return 413;
    case 'ACCOUNT_LOCKED':
      return 423;
    case 'RATE_LIMITED':
      return 429;
    case 'MODEL_GATEWAY_ERROR':
      return 502;
  }
}

/**
 * 取异常的可读消息，用于界面提示、接口响应或日志摘要。
 * - Error 且消息非空：返回其消息；
 * - 其余情况（抛出的是字符串、对象，或消息为空）：返回 fallback；没给 fallback 时返回 String(err)。
 * 记录日志时把异常对象本身交给日志（`log.error('x.y', { err })`），它会保留堆栈；这里只取一句话。
 */
export function errorMessage(err: unknown, fallback?: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback ?? String(err);
}
