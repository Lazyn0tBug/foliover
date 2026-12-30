/**
 * 评审确认（DOC-02 §8.3 confirmReview）：每一次出分后，业务管理员按评审规则的确认依据确认这一次的
 * 结果。确认依据是签字材料的，须选本项目的签字材料（适用条件为签字材料的材料）；确认依据是评分结果的
 * 直接确认，也可以附上本项目的资料。确认后项目人员才看到这一次的结果与意见；决定性评审确认通过后，
 * 项目才进入下一个环节。确认登记只增不改，改依据或说明即更正原来的登记。
 */
import { DomainError } from '../common/errors.ts';
import type { Material } from '../materials/materials.ts';
import {
  materialRefsOf,
  normalizeConfirmationNote,
  supersedesFor,
  type Confirmation,
  type ConfirmationBasis,
} from '../tasks/confirmations.ts';
import type { ReviewRule } from './review-rules.ts';
import type { ReviewExecution } from './types.ts';

/** 一次评审能不能确认：已出分、未作废 */
export function assertRoundConfirmable(execution: ReviewExecution): void {
  if (
    execution.isRevoked ||
    execution.lifecycleStatus !== 'COMPLETED' ||
    (execution.outcome !== 'PASSED' && execution.outcome !== 'FAILED')
  ) {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有已出分、未作废的一次评审才能确认');
  }
}

/**
 * 拟定一条评审确认。materials 是请求里选的资料（已核对属于本项目）；
 * signedKindCodes 是适用条件为签字材料的材料编码。
 */
export function planReviewConfirmation(params: {
  execution: ReviewExecution;
  rule: Pick<ReviewRule, 'confirmBasis'>;
  projectId: string;
  existing: readonly Confirmation[];
  supersedesId?: string | null;
  materials: readonly Material[];
  signedKindCodes: ReadonlySet<string>;
  note?: unknown;
}): Pick<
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
> {
  const { execution, rule, materials } = params;
  assertRoundConfirmable(execution);
  const basis: ConfirmationBasis = rule.confirmBasis;
  if (basis === 'SIGNED_MATERIAL') {
    const signed = materials.filter((m) => params.signedKindCodes.has(m.materialKindCode));
    if (signed.length === 0) {
      throw new DomainError(
        'VALIDATION_ERROR',
        '这个评审按签字材料确认，请先选本项目的签字材料（还没有的先上传）',
      );
    }
  }
  return {
    kind: 'REVIEW_RESULT',
    targetType: 'REVIEW_ROUND',
    targetId: execution.id,
    projectId: params.projectId,
    result: execution.outcome!,
    basis,
    materials: materialRefsOf(materials),
    note: normalizeConfirmationNote(params.note),
    supersedesId: supersedesFor(params.existing, params.supersedesId, '这一次评审的确认'),
  };
}
