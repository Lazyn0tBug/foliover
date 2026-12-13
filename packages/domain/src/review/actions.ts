import {
  RubricSchema,
  buildSubmissionValidator,
  calculateRoundResult,
  calculateSubmissionTotal,
  resolveRoundScoreCap,
  type RoundResultDTO,
  type ScoringRubricSchemaDTO,
  type SubmissionScoresDTO,
} from '../../../rubric-core/src/index.ts';
import { DomainError } from '../common/errors.ts';
import type {
  ExpertAssignmentRecord,
  ProjectNodeRecord,
  ProjectRecord,
  ReviewRoundRecord,
  ReviewSubmissionRecord,
  ReviewTaskRecord,
  ReviewTaskStatus,
  SkillPackageRecord,
  UserRecord,
} from '../common/types.ts';

export function assertCanPublishSkill(skill: SkillPackageRecord): ScoringRubricSchemaDTO {
  if (skill.status !== 'DRAFT') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有草稿状态的评审模板才能发布');
  }
  const check = RubricSchema.safeParse(skill.schemaJson);
  if (!check.valid || !check.data) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `评审模板校验未通过：${check.errors.join('；')}`,
      400,
      check.errors,
    );
  }
  return check.data;
}

export interface ExpertCandidateDTO {
  userId: string;
  displayName: string;
  deptCode: string;
  industryCode: string;
  pendingCount: number;
}

export function rankSuggestedExperts(
  candidates: ExpertCandidateDTO[],
  count: number,
  excludeUserIds: Set<string> = new Set(),
): ExpertCandidateDTO[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new DomainError('VALIDATION_ERROR', '推荐人数必须为正整数');
  }
  const filtered = candidates.filter((c) => !excludeUserIds.has(c.userId));
  if (filtered.length < count) {
    throw new DomainError(
      'EXPERT_AVOIDANCE_CONFLICT',
      `满足行业回避条件的可用专家仅 ${filtered.length} 人，不足需求的 ${count} 人`,
    );
  }

  // Group by pendingCount ascending, shuffle within same pendingCount
  const decorated = filtered.map((c) => ({ c, rand: Math.random() }));
  decorated.sort((a, b) => {
    if (a.c.pendingCount !== b.c.pendingCount) {
      return a.c.pendingCount - b.c.pendingCount;
    }
    return a.rand - b.rand;
  });

  return decorated.slice(0, count).map((d) => d.c);
}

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

export function prepareStartRound(params: {
  task: ReviewTaskRecord;
  project: ProjectRecord;
  rubric: SkillPackageRecord;
  existingRounds: ReviewRoundRecord[];
  experts: UserRecord[];
  requestedArtifactIds: string[];
  projectArtifactIds: Set<string>;
  requestedRubricPackageId?: string;
}): {
  roundNo: number;
  scoreCap: number;
  passScore: number;
  lockedRubricId: string;
} {
  const {
    task,
    project,
    rubric,
    existingRounds,
    experts,
    requestedArtifactIds,
    projectArtifactIds,
    requestedRubricPackageId,
  } = params;

  if (task.status === 'TERMINATED') {
    throw new DomainError(
      'MAX_ROUNDS_REACHED',
      `该评审任务已达到最多次数上限 (${rubric.schemaJson.scoringRule.maxRounds} 次) 并终止`,
    );
  }
  if (project.status !== 'IN_PROGRESS') {
    throw new DomainError('INVALID_STATE_TRANSITION', '项目非进行中状态，不能发起评审');
  }
  if (task.status !== 'WAITING') {
    throw new DomainError('NODE_NOT_READY', '当前评审任务不是「待发起」状态，无法发起评审');
  }
  if (
    task.rubricPackageId &&
    requestedRubricPackageId &&
    requestedRubricPackageId !== task.rubricPackageId
  ) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '同一评审任务必须沿用第 1 次锁定的评审模板版本',
    );
  }
  if (rubric.status !== 'PUBLISHED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只能使用已发布状态的评审模板发起评审');
  }
  if (rubric.packageCode !== task.packageCode) {
    throw new DomainError('VALIDATION_ERROR', '所选评审模板与任务挂接编码不匹配');
  }

  const completedRounds = existingRounds.filter((r) => r.status === 'COMPLETED').length;
  const activeScoring = existingRounds.some((r) => r.status === 'SCORING');
  if (activeScoring) {
    throw new DomainError('INVALID_STATE_TRANSITION', '当前已存在打分中的评审，不能重复发起');
  }

  const rule = rubric.schemaJson.scoringRule;
  if (completedRounds >= rule.maxRounds) {
    throw new DomainError(
      'MAX_ROUNDS_REACHED',
      `该评审任务已达到最多次数上限 (${rule.maxRounds} 次)`,
    );
  }

  const uniqueExpertIds = new Set(experts.map((e) => e.id));
  if (uniqueExpertIds.size !== experts.length) {
    throw new DomainError('VALIDATION_ERROR', '专家名单中存在重复人员');
  }
  assertExpertsSatisfyAvoidance(experts, project.industryCode);

  if (!Array.isArray(requestedArtifactIds) || requestedArtifactIds.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '发起评审时至少需要勾选 1 份评审材料');
  }
  for (const aid of requestedArtifactIds) {
    if (!projectArtifactIds.has(aid)) {
      throw new DomainError('VALIDATION_ERROR', `材料 ${aid} 不属于当前项目`);
    }
  }

  const nonVoidedCount = existingRounds.filter((r) => r.status !== 'VOIDED').length;
  const roundNo = nonVoidedCount + 1;
  const scoreCap = resolveRoundScoreCap(rule, roundNo);

  return {
    roundNo,
    scoreCap,
    passScore: rule.passScore,
    lockedRubricId: rubric.id,
  };
}

export function validateAndScoreSubmission(params: {
  round: ReviewRoundRecord;
  assignment: ExpertAssignmentRecord | undefined;
  submission: ReviewSubmissionRecord | undefined;
  rubricSchema: ScoringRubricSchemaDTO;
  scores: SubmissionScoresDTO;
  overallComment: string;
}): { totalScore: number } {
  const { round, assignment, submission, rubricSchema, scores, overallComment } = params;

  if (round.status !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '本次评审已出分或已撤回，不能再提交评分');
  }
  if (!assignment || assignment.status !== 'ASSIGNED') {
    throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效分配专家');
  }
  if (submission && submission.status !== 'DRAFT') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '您的评分已提交，如需修改请联系业务管理员退回',
    );
  }

  const validator = buildSubmissionValidator(rubricSchema);
  const res = validator.validateSubmit(scores, overallComment);
  if (!res.valid) {
    throw new DomainError(
      'VALIDATION_ERROR',
      res.issues[0]?.message ?? '评分校验未通过',
      400,
      res.issues,
    );
  }

  const totalScore = calculateSubmissionTotal(rubricSchema, scores);
  return { totalScore };
}

export function assertCanReturnSubmission(
  round: ReviewRoundRecord,
  submission: ReviewSubmissionRecord | undefined,
  reason: string,
): void {
  if (round.status !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中的评审才能退回专家评分');
  }
  if (!submission || submission.status !== 'SUBMITTED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只能退回处于「已提交」状态的专家评分');
  }
  if (!reason || reason.trim().length === 0) {
    throw new DomainError('VALIDATION_ERROR', '退回专家评分必须填写原因');
  }
}

export function assertCanReplaceExpert(params: {
  round: ReviewRoundRecord;
  oldAssignment: ExpertAssignmentRecord | undefined;
  oldSubmission: ReviewSubmissionRecord | undefined;
  newExpert: UserRecord | undefined;
  projectIndustryCode: string;
  activeExpertIds: Set<string>;
  reason: string;
}): void {
  const {
    round,
    oldAssignment,
    oldSubmission,
    newExpert,
    projectIndustryCode,
    activeExpertIds,
    reason,
  } = params;
  if (round.status !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中的评审才能更换专家');
  }
  if (!oldAssignment || oldAssignment.status !== 'ASSIGNED') {
    throw new DomainError('NOT_FOUND', '未找到待更换的有效专家分配记录');
  }
  if (oldSubmission && oldSubmission.status === 'SUBMITTED') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '该专家已提交评分，如需调整请先「退回修改」，不能直接更换',
    );
  }
  if (!reason || reason.trim().length === 0) {
    throw new DomainError('VALIDATION_ERROR', '更换专家必须填写原因');
  }
  if (!newExpert) {
    throw new DomainError('NOT_FOUND', '未找到拟替换的新专家');
  }
  if (activeExpertIds.has(newExpert.id)) {
    throw new DomainError('VALIDATION_ERROR', '新专家已在本次评审名单中');
  }
  assertExpertsSatisfyAvoidance([newExpert], projectIndustryCode);
}

export function computeRoundCompletion(params: {
  round: ReviewRoundRecord;
  assignments: ExpertAssignmentRecord[];
  submissions: ReviewSubmissionRecord[];
  maxRounds: number;
}): {
  result: RoundResultDTO;
  submittedExpertCount: number;
  nextTaskStatus: ReviewTaskStatus;
} {
  const { round, assignments, submissions, maxRounds } = params;
  if (round.status !== 'SCORING') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只有打分中的评审才能执行出分');
  }

  const activeExperts = assignments.filter((a) => a.status === 'ASSIGNED');
  if (activeExperts.length === 0) {
    throw new DomainError('INVALID_STATE_TRANSITION', '本次评审没有有效分配专家');
  }

  const humanSubMap = new Map<string, ReviewSubmissionRecord>();
  for (const s of submissions) {
    if (s.reviewerType === 'HUMAN' && s.status !== 'DISCARDED' && s.reviewerId) {
      humanSubMap.set(s.reviewerId, s);
    }
  }

  const totals: number[] = [];
  for (const exp of activeExperts) {
    const sub = humanSubMap.get(exp.userId);
    if (!sub || sub.status !== 'SUBMITTED' || typeof sub.totalScore !== 'number') {
      throw new DomainError('NOT_ALL_SUBMITTED', '仍有分配的专家尚未提交评分，全部提交后才能出分');
    }
    totals.push(sub.totalScore);
  }

  const result = calculateRoundResult(totals, round.scoreCap, round.passScore);
  const nextTaskStatus: ReviewTaskStatus = result.passed
    ? 'PASSED'
    : round.roundNo >= maxRounds
      ? 'TERMINATED'
      : 'FAILED';

  return {
    result,
    submittedExpertCount: totals.length,
    nextTaskStatus,
  };
}

export function assertCanResubmitReview(task: ReviewTaskRecord): void {
  if (task.status !== 'FAILED') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '只有处于「不合格」状态的评审任务才能重新提交',
    );
  }
}

export function assertCanVoidRound(params: {
  task: ReviewTaskRecord;
  round: ReviewRoundRecord;
  node: ProjectNodeRecord;
  nextNode: ProjectNodeRecord | undefined;
  reason: string;
}): void {
  const { task, round, node, nextNode, reason } = params;
  if (!reason || reason.trim().length === 0) {
    throw new DomainError('VALIDATION_ERROR', '撤回评审结果必须填写原因');
  }
  if (round.status !== 'COMPLETED') {
    throw new DomainError('INVALID_STATE_TRANSITION', '只能撤回处于「已出分」状态的评审');
  }
  if (task.currentRoundId !== round.id) {
    throw new DomainError('INVALID_STATE_TRANSITION', '只能撤回该评审任务最近一次已出分的评审结果');
  }
  if (
    round.isPassed &&
    node.nodeStatus === 'COMPLETED' &&
    nextNode &&
    nextNode.nodeStatus !== 'IN_PROGRESS'
  ) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '下一节点已提交评审或已确认完成，不能再撤回本节点的合格评审结果',
    );
  }
}
