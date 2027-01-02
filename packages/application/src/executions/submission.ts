/**
 * 专家本人的评分：查看自己的评分表与已填内容，提交或重新提交评分。
 */
import crypto from 'node:crypto';
import { validateExpertScoreSubmission } from '../../../domain/src/review/execution/scores.ts';
import { buildObjectiveEntryView } from '../../../domain/src/review/objective.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type { ExpertScoreDTO } from '../../../rubric-core/src/index.ts';
import type { UseCaseContext, ReqBody } from '../context.ts';
import { emitWorkflowFact } from '../workflow-fact.ts';
import { isScoreBlind } from '../../../domain/src/common/permissions.ts';

export async function getMySubmission(ctx: UseCaseContext, input: { execId: string }) {
  const { repos, actor } = ctx;
  if (isScoreBlind(actor)) {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止进入专家评分工作台');
  }
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  const assignment = await repos.executions.findActiveExecutionAssignment(execId, actor.id);
  if (!assignment) {
    throw new DomainError('FORBIDDEN_ROLE', '您不是本次评审的有效分配专家');
  }

  const activity = await repos.activities.findActivityById(exec.activityId);
  const project = activity ? await repos.projects.findProjectById(activity.projectId) : undefined;

  // 不设服务端草稿；未提交时 submission 为空。
  // 客观数据由业务管理员在开评前录完并冻结，专家只读；筹备期不给专家看。
  const [submission, objectiveValues] = await Promise.all([
    repos.executions.findExecutionSubmission(execId, actor.id),
    exec.lifecycleStatus === 'PREPARING'
      ? Promise.resolve([])
      : repos.executions.listExecutionObjectiveValues(execId),
  ]);
  const objectiveItems =
    exec.lifecycleStatus === 'PREPARING'
      ? []
      : buildObjectiveEntryView({ execution: exec, values: objectiveValues, editable: false })
          .items;

  return {
    execution: {
      id: exec.id,
      activityId: exec.activityId,
      depth: exec.depth,
      sequenceNo: exec.sequenceNo,
      lifecycleStatus: exec.lifecycleStatus,
      isRevoked: exec.isRevoked,
      scoreCap: exec.scoreCap,
      rubricSnapshot: exec.rubricSnapshot,
      sopSnapshot: exec.sopSnapshot,
      materialsSnapshot: exec.materialsSnapshot,
    },
    activity,
    project,
    submission: submission ?? null,
    objectiveItems,
  };
}

/**
 * 提交专家评分。整份写入，只含主观项；出分前可重新提交覆盖本人上次的评分（提交时间随之更新）。
 * 不设草稿：未提交前什么都不存。
 */
export async function submitMySubmission(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'submission'> },
) {
  const { repos, actor } = ctx;
  if (isScoreBlind(actor)) {
    throw new DomainError('FORBIDDEN_ROLE', '系统管理员禁止提交评审评分');
  }
  const execId = String(input.execId);
  const body = input.body;
  const score: ExpertScoreDTO = {
    items: body.items,
    overallComment: typeof body.overallComment === 'string' ? body.overallComment : '',
  };

  const submitted = await repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const [assignment, existingSub, activity] = await Promise.all([
      tx.executions.findActiveExecutionAssignment(execId, actor.id),
      tx.executions.findExecutionSubmission(execId, actor.id),
      tx.activities.findActivityById(exec.activityId),
    ]);
    const project = activity ? await tx.projects.findProjectById(activity.projectId) : undefined;

    const normalized = validateExpertScoreSubmission({ execution: exec, assignment, score });

    const subId = existingSub?.id ?? crypto.randomUUID();
    await tx.executions.upsertExecutionSubmission({
      id: subId,
      executionId: execId,
      expertId: actor.id,
      score: normalized,
      overallComment: normalized.overallComment,
    });

    // 全部有效专家都已提交时提醒业务管理员出分（重新提交不重复提醒）
    const [assignments, subs] = await Promise.all([
      tx.executions.listExecutionAssignments(execId),
      tx.executions.listExecutionSubmissions(execId),
    ]);
    const activeExpertIds = assignments.filter((a) => a.status === 'ASSIGNED').map((a) => a.userId);
    const submittedExpertIds = new Set(subs.map((sub) => sub.expertId));
    const allSubmitted =
      activeExpertIds.length > 0 && activeExpertIds.every((id) => submittedExpertIds.has(id));
    const resubmitted = Boolean(existingSub);

    const notify =
      allSubmitted && !resubmitted && project && activity
        ? {
            eventType: 'REVIEW_ALL_SUBMITTED' as const,
            recipientIds: await tx.projects.listActiveBizAdminIds(),
            includeActor: true,
            category: 'TODO_COMPLETE',
            title: `待出分：${project.name} · ${activity.title}（第 ${exec.depth} 次）`,
            content: '所有有效分配专家均已提交评分，可以汇总出分（客观数据已在开评前录齐）。',
            targetUrl: `/activities/${activity.id}`,
            refEntityId: execId,
          }
        : undefined;

    const projectId = project?.id ?? activity?.projectId;
    if (projectId) {
      await emitWorkflowFact(tx, ctx, {
        ontologyAction: 'submitScore',
        objectType: 'Score',
        objectId: subId,
        action: resubmitted ? 'SUBMISSION_RESUBMITTED' : 'SUBMISSION_SUBMITTED',
        targetType: 'REVIEW_SUBMISSION',
        coordinates: {
          projectSetId: project?.projectSetId ?? null,
          projectId,
        },
        publicFact: { executionId: execId, allSubmitted },
        notify,
      });
    }

    return (await tx.executions.findExecutionSubmission(execId, actor.id))!;
  });

  return submitted;
}
