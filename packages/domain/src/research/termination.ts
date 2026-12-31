/**
 * 研发中止的登记（DOC-02 §6.1、§8.2）：评审结果不决定结局。评审次数用尽的项目停在所在环节，
 * 业务管理员根据评审意见与规则判断，决定中止的在项目上登记，写明原因，可以附上本项目的资料。
 * 只能在立项之后、交付之前登记；有一次评审正在打分时先不登记，等出分后再登记。
 * 研发中止登记不可撤销。
 */
import { DomainError } from '../common/errors.ts';
import type { Material } from '../materials/materials.ts';
import {
  materialRefsOf,
  normalizeConfirmationNote,
  validConfirmation,
  type Confirmation,
} from '../tasks/confirmations.ts';
import type { ProjectProgress, StageCode } from './stages.ts';

/** 可以登记研发中止的环节：立项之后、交付之前 */
const TERMINABLE_STAGES: ReadonlySet<StageCode> = new Set([
  'DAILY',
  'INITIAL_ACCEPTANCE',
  'FINAL_ACCEPTANCE',
]);

type TerminationFields = Pick<
  Confirmation,
  | 'kind'
  | 'targetType'
  | 'targetId'
  | 'projectId'
  | 'result'
  | 'basis'
  | 'materials'
  | 'note'
  | 'supersedesId'
>;

function requiredReason(value: unknown, label: string): string {
  const reason = normalizeConfirmationNote(value, label);
  if (!reason) throw new DomainError('VALIDATION_ERROR', `请填写${label}`);
  return reason;
}

/** 项目当前是否登记了研发中止（有效登记为中止） */
export function isTerminated(rows: readonly Confirmation[]): boolean {
  return validConfirmation(rows)?.result === 'TERMINATED';
}

export function planTermination(params: {
  projectId: string;
  progress: ProjectProgress;
  existing: readonly Confirmation[];
  /** 项目有正在打分的评审 */
  hasScoring: boolean;
  reason: unknown;
  materials: readonly Material[];
}): TerminationFields {
  const { progress } = params;
  if (isTerminated(params.existing)) {
    throw new DomainError('INVALID_STATE_TRANSITION', '项目已登记研发中止');
  }
  if (progress.outcome !== 'ONGOING' || !progress.stageCode) {
    throw new DomainError('INVALID_STATE_TRANSITION', `项目已${progress.label}，不能登记研发中止`);
  }
  if (!TERMINABLE_STAGES.has(progress.stageCode)) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '研发中止只能在立项之后、交付之前登记；立项的终止由立项任务上的退回或撤回决定',
    );
  }
  if (params.hasScoring) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '项目有评审正在打分，打分不会中止，请等出分后再登记研发中止',
    );
  }
  return {
    kind: 'RESEARCH_TERMINATION',
    targetType: 'PROJECT',
    targetId: params.projectId,
    projectId: params.projectId,
    result: 'TERMINATED',
    basis: null,
    materials: materialRefsOf(params.materials),
    note: requiredReason(params.reason, '中止原因'),
    supersedesId: null,
  };
}
