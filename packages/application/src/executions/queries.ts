/**
 * 评审执行的查看与导出：执行详情、评分进度、评审结果与结果工作簿。
 */
import { assertCanViewExecutionScores } from '../../../domain/src/activities/review/execution/scores.ts';
import { objectiveProgress } from '../../../domain/src/activities/review/objective.ts';
import { isOverallScore } from '../../../domain/src/activities/review/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { assertCanViewProject, sanitizeExecutionForRole } from '../review-shared.ts';
import type { UseCaseContext } from '../context.ts';
import { isScoreBlind } from '../../../domain/src/common/permissions.ts';

export async function getExecution(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, actor } = ctx;
  if (isScoreBlind(actor)) {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看评审执行详情');
  }
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const activity = await repos.activities.findActivityById(exec.activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

  const activeAssignment = await repos.executions.findActiveExecutionAssignment(execId, actor.id);
  if (!activeAssignment) {
    await assertCanViewProject(repos, actor, activity.projectId);
  }

  const project = await repos.projects.findProjectById(activity.projectId);
  const [assignments, objectiveValues] = await Promise.all([
    repos.executions.listExecutionAssignmentsWithUsers(execId),
    repos.executions.listExecutionObjectiveValues(execId),
  ]);

  return {
    execution: sanitizeExecutionForRole(exec, actor),
    activity,
    project,
    objectiveProgress: objectiveProgress(exec.rubricSnapshot, objectiveValues),
    experts: assignments.map((a) => ({
      id: a.id,
      userId: a.userId,
      displayName: a.displayName,
      deptCode: a.deptCode,
      industryCode: a.industryCode,
      assignMode: a.assignMode,
      status: a.status,
      replaceReason: a.replaceReason ?? null,
    })),
  };
}

export async function getExecutionProgress(ctx: UseCaseContext, input: { execId: string }) {
  const { repos } = ctx;
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const [assignments, submissions] = await Promise.all([
    repos.executions.listExecutionAssignmentsWithUsers(execId),
    repos.executions.listExecutionSubmissions(execId),
  ]);
  const subMap = new Map(submissions.map((sub) => [sub.expertId, sub] as const));

  // Strictly NO scores or comments returned here
  return {
    executionId: exec.id,
    lifecycleStatus: exec.lifecycleStatus,
    isRevoked: exec.isRevoked,
    experts: assignments.map((a) => {
      const sub = subMap.get(a.userId);
      return {
        assignmentId: a.id,
        userId: a.userId,
        username: a.username,
        displayName: a.displayName,
        deptCode: a.deptCode,
        industryCode: a.industryCode,
        assignMode: a.assignMode,
        assignStatus: a.status,
        replaceReason: a.replaceReason ?? null,
        submissionId: sub?.id ?? null,
        submitted: Boolean(sub),
        submittedAt: sub?.submittedAt ?? null,
      };
    }),
  };
}

export async function getExecutionResult(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, actor } = ctx;
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const activity = await repos.activities.findActivityById(exec.activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

  // Deny SYS_ADMIN first, then check project visibility & SCORING blind isolation
  if (isScoreBlind(actor)) {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止查看任何评审分值与专家意见明细');
  }
  const activeAssignment = await repos.executions.findActiveExecutionAssignment(execId, actor.id);
  if (!activeAssignment) {
    await assertCanViewProject(repos, actor, activity.projectId);
  }
  assertCanViewExecutionScores(actor.platformRole, exec);

  const project = await repos.projects.findProjectById(activity.projectId);
  const overall = exec.overallScore;

  if (!isOverallScore(overall)) {
    return {
      execution: exec,
      activity,
      project,
      abortedBeforeCompletion: true,
      revokeReason: exec.revokeReason ?? null,
      overallScore: null,
      experts: [],
    };
  }

  // 打分记录表：总体评分与各专家评分并列（专家评分是总体评分的子列）
  const expertSubmissions = await repos.executions.listExecutionSubmissionsWithUsers(execId);
  return {
    execution: exec,
    activity,
    project,
    abortedBeforeCompletion: false,
    revokeReason: exec.revokeReason ?? null,
    overallScore: overall,
    experts: expertSubmissions.map((sub) => ({
      submissionId: sub.id,
      userId: sub.expertId,
      displayName: sub.displayName,
      deptCode: sub.deptCode,
      industryCode: sub.industryCode,
      score: sub.score,
      overallComment: sub.overallComment,
      submittedAt: sub.submittedAt,
    })),
  };
}

/** 汇总成绩表导出：校验权限与状态，生成工作簿；HTTP 下载头由接口层设置。 */
export async function exportExecutionWorkbook(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, services, actor } = ctx;

  if (isScoreBlind(actor)) {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止导出评审分值明细');
  }
  const execId = input.execId;
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const activity = await repos.activities.findActivityById(exec.activityId);
  if (!activity) throw new DomainError('NOT_FOUND', '活动不存在');

  const project = await assertCanViewProject(repos, actor, activity.projectId);
  assertCanViewExecutionScores(actor.platformRole, exec);

  const overall = exec.overallScore;
  if (!isOverallScore(overall)) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '该评审在打分完成前已中止撤回，无可导出的汇总成绩表',
    );
  }

  const experts = await repos.executions.listExecutionSubmissionsWithUsers(execId);
  const workbook = await services.buildExecutionExportWorkbook({
    projectName: project.name,
    projectCode: project.projectCode,
    stageName: activity.stageName,
    activityTitle: activity.title,
    depth: exec.depth,
    sequenceNo: exec.sequenceNo,
    rubric: exec.rubricSnapshot,
    overallScore: overall,
    experts: experts.map((e) => ({
      displayName: e.displayName,
      score: e.score,
      submittedAt: e.submittedAt,
    })),
  });

  return { fileName: `${project.projectCode}_${activity.title}_D${exec.depth}.xlsx`, workbook };
}
