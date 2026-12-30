/**
 * 立项确认、立项退回与项目负责人主动撤回（DOC-02 §6.1、§8.2）：
 * - 立项确认登记已立项或未立项：已立项须至少选 1 份本项目依据资料（如立项批复、立项合同），
 *   进入日常管理；未立项须填原因、依据资料可选，项目结局为未立项。
 * - 业务管理员可退回立项中的项目，项目负责人可主动撤回，项目结局为未立项，不再评审。
 * - 均一次性确认生效，不设更正/撤销流程。
 */
import { DomainError } from '../common/errors.ts';
import type { Material } from '../materials/materials.ts';
import {
  materialRefsOf,
  normalizeConfirmationNote,
  type Confirmation,
} from '../tasks/confirmations.ts';
import type { ProjectProgress } from './stages.ts';

export type InitiationConfirmResult = 'INITIATED' | 'NOT_INITIATED';
export type InitiationTerminateResult = 'RETURNED' | 'WITHDRAWN';

type PlannedConfirmation = Omit<Confirmation, 'id' | 'registeredBy' | 'registeredAt'>;

function assertInInitiationAndUnresolved(
  progress: ProjectProgress,
  existing: readonly Confirmation[],
  actionLabel: string,
): void {
  if (progress.outcome !== 'ONGOING' || progress.stageCode !== 'INITIATION') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `只有处于「立项」环节且进行中的项目才能${actionLabel}`,
    );
  }
  const settled = existing.some(
    (c) => c.kind === 'INITIATION_CONFIRMATION' || c.kind === 'INITIATION_TERMINATION',
  );
  if (settled) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '该项目已完成立项确认或已终止立项，不能重复操作',
    );
  }
}

export function planInitiationConfirmation(input: {
  projectId: string;
  progress: ProjectProgress;
  existing: readonly Confirmation[];
  hasScoring: boolean;
  result: InitiationConfirmResult;
  materials: readonly Material[];
  note: unknown;
}): PlannedConfirmation {
  assertInInitiationAndUnresolved(input.progress, input.existing, '登记立项确认');
  const note = normalizeConfirmationNote(input.note, '说明');
  if (input.result === 'INITIATED') {
    if (input.materials.length === 0) {
      throw new DomainError(
        'VALIDATION_ERROR',
        '登记已立项须至少选择 1 份本项目依据资料（如立项批复、立项合同）',
      );
    }
  } else {
    if (input.hasScoring) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        '项目有正在打分的评审，请等出分后再登记未立项',
      );
    }
    if (!note) {
      throw new DomainError('VALIDATION_ERROR', '登记未立项必须填写原因或说明');
    }
  }

  return {
    kind: 'INITIATION_CONFIRMATION',
    targetType: 'PROJECT',
    targetId: input.projectId,
    projectId: input.projectId,
    result: input.result,
    basis: input.materials.length > 0 ? 'SIGNED_MATERIAL' : null,
    materials: materialRefsOf(input.materials),
    note,
    supersedesId: null,
  };
}

export function planInitiationTermination(input: {
  projectId: string;
  progress: ProjectProgress;
  existing: readonly Confirmation[];
  hasScoring: boolean;
  result: InitiationTerminateResult;
  reason: unknown;
}): PlannedConfirmation {
  const label = input.result === 'RETURNED' ? '退回项目' : '撤回项目';
  assertInInitiationAndUnresolved(input.progress, input.existing, label);
  if (input.hasScoring) {
    throw new DomainError('INVALID_STATE_TRANSITION', `项目有正在打分的评审，请等出分后再${label}`);
  }
  const reason = normalizeConfirmationNote(input.reason, '原因');
  if (!reason) {
    throw new DomainError('VALIDATION_ERROR', `${label}必须填写原因`);
  }
  return {
    kind: 'INITIATION_TERMINATION',
    targetType: 'PROJECT',
    targetId: input.projectId,
    projectId: input.projectId,
    result: input.result,
    basis: null,
    materials: [],
    note: reason,
    supersedesId: null,
  };
}
