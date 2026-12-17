/**
 * 专家评分的规则：提交内容按评分模型校验，以及谁能在什么时候看到评分（盲评）。
 */
import {
  buildHybridSubmissionValidator,
  normalizeExpertScore,
  type ExpertScoreDTO,
} from '../../../../../rubric-core/src/index.ts';
import { DomainError } from '../../../common/errors.ts';
import { isScoreBlind } from '../../../common/permissions.ts';
import type { PlatformRole } from '../../../common/types.ts';
import type { ExecutionExpertAssignment, ReviewExecution } from '../types.ts';

/**
 * 校验专家提交（或出分前重新提交）的评分。
 * 不设草稿：只有完整、合规的评分才能写入；出分或撤回后不能再改。
 * 返回只含主观项、按评分模型顺序整理过的评分。
 */
export function validateExpertScoreSubmission(params: {
  execution: ReviewExecution;
  assignment: ExecutionExpertAssignment | undefined;
  score: ExpertScoreDTO;
}): ExpertScoreDTO {
  const { execution, assignment, score } = params;
  if (execution.isRevoked || execution.lifecycleStatus !== 'SCORING') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '本次评审已出分或已撤回，不能再提交或修改评分',
    );
  }
  if (!assignment || assignment.status !== 'ASSIGNED') {
    throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效分配专家');
  }

  const validator = buildHybridSubmissionValidator(execution.rubricSnapshot);
  const res = validator.validateSubmit(score);
  if (!res.valid) {
    throw new DomainError(
      'VALIDATION_ERROR',
      res.issues[0]?.message ?? '评分填报校验未通过',
      400,
      res.issues,
    );
  }
  return normalizeExpertScore(execution.rubricSnapshot, score);
}

export function assertCanViewExecutionScores(
  platformRole: PlatformRole,
  execution: ReviewExecution,
): void {
  if (isScoreBlind(platformRole)) {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看任何评审分值与专家意见明细');
  }
  if (!execution.isRevoked && execution.lifecycleStatus === 'SCORING') {
    throw new DomainError(
      'SCORING_IN_PROGRESS',
      '专家正在评审打分中，出分前禁止查看汇总结果或导出',
    );
  }
  if (!execution.isRevoked && execution.lifecycleStatus === 'PREPARING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '评审尚未发起，暂无评审结果');
  }
}
