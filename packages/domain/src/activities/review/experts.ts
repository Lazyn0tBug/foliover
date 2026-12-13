import { DomainError } from '../../common/errors.ts';
import type { UserRecord } from '../../common/types.ts';

/** 可分配给评审的候选专家（已按行业回避过滤）。 */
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

/** 行业回避与专家资格校验（DOC-00 §3.1、DOC-01 规则 4）。 */
export function assertExpertsSatisfyAvoidance(
  experts: UserRecord[],
  projectIndustryCode: string,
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
    if (exp.industryCode === projectIndustryCode) {
      throw new DomainError(
        'EXPERT_AVOIDANCE_CONFLICT',
        `专家「${exp.displayName}」与当前项目同属行业 ${projectIndustryCode}，触发行业回避限制`,
      );
    }
  }
}
