/**
 * 回避规则库（DOC-02 §7.1 回避、DOC-04 §2.5）。
 *
 * 每条规则是纯函数：给定人员、项目与上下文，命中时返回回避原因，否则返回 null。
 * 任务模块只认识“人员”和“项目”，不引用任何活动细节；各任务类型声明自己使用哪些规则，
 * 评审任务使用全部三条。职级 jobGrade 只记录，不参与任何规则。
 */

export type AvoidanceReason = 'SAME_INDUSTRY' | 'SAME_DEPT' | 'PROJECT_MEMBER' | 'REVIEW_ORGANIZER';

export interface AvoidancePerson {
  id: string;
  deptCode: string;
  industryCode: string;
}

export interface AvoidanceProject {
  deptCode: string;
  industryCode: string;
  ownerId: string;
}

export interface AvoidanceContext {
  /** 项目成员（含负责人）的人员 id。 */
  projectMemberIds: ReadonlySet<string>;
  /** 组织本次评审的业务管理员 id（兼任冲突：组织评审的业务管理员不担任专家）。 */
  organizerId?: string | null;
}

export type AvoidanceRule = (
  person: AvoidancePerson,
  project: AvoidanceProject,
  ctx: AvoidanceContext,
) => AvoidanceReason | null;

export const AVOIDANCE_RULES: Readonly<Record<AvoidanceReason, AvoidanceRule>> = {
  SAME_INDUSTRY: (person, project) =>
    person.industryCode === project.industryCode ? 'SAME_INDUSTRY' : null,
  SAME_DEPT: (person, project) => (person.deptCode === project.deptCode ? 'SAME_DEPT' : null),
  PROJECT_MEMBER: (person, project, ctx) =>
    person.id === project.ownerId || ctx.projectMemberIds.has(person.id) ? 'PROJECT_MEMBER' : null,
  REVIEW_ORGANIZER: (person, _project, ctx) =>
    ctx.organizerId && person.id === ctx.organizerId ? 'REVIEW_ORGANIZER' : null,
};

/** 三条回避规则（同行业、同部门、项目成员）。 */
export const ALL_AVOIDANCE_REASONS: readonly AvoidanceReason[] = [
  'SAME_INDUSTRY',
  'SAME_DEPT',
  'PROJECT_MEMBER',
];

/** 专家组评审：三条回避规则 + 组织评审的业务管理员兼任冲突。 */
export const EXPERT_GROUP_REASONS: readonly AvoidanceReason[] = [
  'SAME_INDUSTRY',
  'SAME_DEPT',
  'PROJECT_MEMBER',
  'REVIEW_ORGANIZER',
];

/** 正式评审会：不做同行业/同部门回避校验，只检查兼任冲突（项目人员、组织评审的业务管理员）。 */
export const FORMAL_MEETING_CONFLICT_REASONS: readonly AvoidanceReason[] = [
  'PROJECT_MEMBER',
  'REVIEW_ORGANIZER',
];

/** 按评审组织方式选择要检查的规则集合。 */
export function reasonsForReviewMode(
  reviewMode: 'EXPERT_GROUP' | 'FORMAL_MEETING' | null | undefined,
): readonly AvoidanceReason[] {
  return reviewMode === 'FORMAL_MEETING' ? FORMAL_MEETING_CONFLICT_REASONS : EXPERT_GROUP_REASONS;
}

export const AVOIDANCE_REASON_LABELS: Readonly<Record<AvoidanceReason, string>> = {
  SAME_INDUSTRY: '同行业',
  SAME_DEPT: '同部门',
  PROJECT_MEMBER: '项目成员',
  REVIEW_ORGANIZER: '组织评审的业务管理员',
};

/** 逐条运行规则，返回全部命中的回避原因（按规则顺序）；空数组表示不冲突。 */
export function evaluateAvoidance(
  person: AvoidancePerson,
  project: AvoidanceProject,
  ctx: AvoidanceContext,
  reasons: readonly AvoidanceReason[] = ALL_AVOIDANCE_REASONS,
): AvoidanceReason[] {
  const hits: AvoidanceReason[] = [];
  for (const reason of reasons) {
    const hit = AVOIDANCE_RULES[reason](person, project, ctx);
    if (hit) hits.push(hit);
  }
  return hits;
}

/** 把命中的回避原因写成一句中文说明，例如“同行业、同部门”。 */
export function describeAvoidance(reasons: readonly AvoidanceReason[]): string {
  return reasons.map((r) => AVOIDANCE_REASON_LABELS[r]).join('、');
}
