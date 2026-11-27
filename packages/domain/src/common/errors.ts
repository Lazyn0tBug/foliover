export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'MUST_CHANGE_PASSWORD'
  | 'FORBIDDEN_ROLE'
  | 'SCORING_IN_PROGRESS'
  | 'NOT_FOUND'
  | 'INVALID_STATE_TRANSITION'
  | 'NODE_NOT_READY'
  | 'MAX_ROUNDS_REACHED'
  | 'NOT_ALL_SUBMITTED'
  | 'VERSION_CONFLICT'
  | 'EXPERT_AVOIDANCE_CONFLICT'
  | 'ACCOUNT_LOCKED'
  | 'MODEL_GATEWAY_ERROR';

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
      return 403;
    case 'NOT_FOUND':
      return 404;
    case 'INVALID_STATE_TRANSITION':
    case 'NODE_NOT_READY':
    case 'MAX_ROUNDS_REACHED':
    case 'NOT_ALL_SUBMITTED':
    case 'VERSION_CONFLICT':
      return 409;
    case 'EXPERT_AVOIDANCE_CONFLICT':
      return 422;
    case 'ACCOUNT_LOCKED':
      return 423;
    case 'MODEL_GATEWAY_ERROR':
      return 502;
  }
}
