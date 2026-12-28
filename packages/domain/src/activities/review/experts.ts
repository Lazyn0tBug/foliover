import { DomainError } from '../../common/errors.ts';
import { isScoreBlind } from '../../common/permissions.ts';
import type { UserRecord } from '../../common/types.ts';
import {
  describeAvoidance,
  evaluateAvoidance,
  type AvoidanceContext,
  type AvoidanceProject,
} from '../../tasks/avoidance.ts';

/** 可分配给评审的候选专家（已按三条回避规则过滤）。 */
export interface ExpertCandidateDTO {
  userId: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  pendingCount: number;
}

/** 从候选专家中排除与项目命中任一回避规则的人员（DOC-02 §7.1 回避）。 */
export function excludeConflictingCandidates<T extends ExpertCandidateDTO>(
  candidates: T[],
  project: AvoidanceProject,
  ctx: AvoidanceContext,
): T[] {
  return candidates.filter(
    (c) =>
      evaluateAvoidance(
        { id: c.userId, deptCode: c.deptCode, industryCode: c.industryCode },
        project,
        ctx,
      ).length === 0,
  );
}

/** 专家资格与回避校验（DOC-02 §7.1 回避、DOC-03 §3.4 第 4 条）：同行业、同部门、项目成员任一命中即回避。 */
export function assertExpertsSatisfyAvoidance(
  experts: UserRecord[],
  project: AvoidanceProject,
  ctx: AvoidanceContext,
): void {
  if (experts.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '发起评审至少需要分配 1 位专家');
  }
  for (const exp of experts) {
    if (exp.status !== 'ACTIVE') {
      throw new DomainError(
        'EXPERT_AVOIDANCE_CONFLICT',
        `人员「${exp.displayName}」账号已禁用，不能参与评审`,
      );
    }
    if (isScoreBlind(exp)) {
      throw new DomainError(
        'EXPERT_AVOIDANCE_CONFLICT',
        `人员「${exp.displayName}」为系统管理员，实行分数盲视隔离，不能参与评审`,
      );
    }
    if (!exp.isExpert) {
      throw new DomainError('EXPERT_AVOIDANCE_CONFLICT', `人员「${exp.displayName}」不在专家库中`);
    }
    const hits = evaluateAvoidance(exp, project, ctx);
    if (hits.length > 0) {
      throw new DomainError(
        'EXPERT_AVOIDANCE_CONFLICT',
        `专家「${exp.displayName}」与当前项目${describeAvoidance(hits)}，触发回避`,
        422,
        hits,
      );
    }
  }
}
