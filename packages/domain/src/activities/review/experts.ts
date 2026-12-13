import { DomainError } from '../../common/errors.ts';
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

/**
 * 按待评负荷推荐专家（DOC-01 规则 4）：待评数少者优先，同负荷按姓名稳定排序，
 * 保证同一输入得到同一推荐结果。候选人数不足时返回全部可用候选。
 */
export function rankSuggestedExperts(
  candidates: ExpertCandidateDTO[],
  count: number,
  excludeUserIds: ReadonlySet<string> = new Set(),
): ExpertCandidateDTO[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new DomainError('VALIDATION_ERROR', '推荐人数必须为正整数');
  }
  return candidates
    .filter((c) => !excludeUserIds.has(c.userId))
    .sort(
      (a, b) =>
        a.pendingCount - b.pendingCount ||
        a.displayName.localeCompare(b.displayName, 'zh-Hans-CN') ||
        a.userId.localeCompare(b.userId),
    )
    .slice(0, count);
}

/** 从候选专家中排除与项目命中任一回避规则的人员（DOC-00 §2.9）。 */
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

/** 专家资格与回避校验（DOC-00 §2.9、DOC-01 规则 4）：同行业、同部门、项目成员任一命中即回避。 */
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
