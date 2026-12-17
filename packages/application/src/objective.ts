/**
 * v7.2 客观数据录入（DOC-03 §2.3、§3.5）。
 * 只由业务管理员在执行节点筹备期（PREPARING、未撤回）录入；开评前须录完，开评后冻结。
 * 保存时按当前快照的公式算出结果一并存下，出分直接抄录、不重算。
 */
import {
  buildObjectiveEntryView,
  planObjectiveSave,
  recomputeObjectiveRows,
} from '../../domain/src/activities/review/objective.ts';
import type { ReviewExecution } from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { HybridRubricSchemaDTO, ObjectiveEntryViewDTO } from '../../rubric-core/src/index.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import { can } from '../../domain/src/common/permissions.ts';

function isEditable(execution: ReviewExecution): boolean {
  return execution.lifecycleStatus === 'PREPARING' && !execution.isRevoked;
}

/**
 * 查看客观数据：业务管理员随时可看；本次评审的有效专家只在开评后只读可看（筹备期 403）；
 * 其他人一律 404，不暴露节点是否存在。
 */
export async function getExecutionObjective(
  ctx: UseCaseContext,
  input: { execId: string },
): Promise<ObjectiveEntryViewDTO> {
  const { repos, actor } = ctx;
  const execId = String(input.execId);
  const exec = await repos.executions.findExecutionById(execId);
  if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

  if (!can(actor, 'EXECUTION_ORCHESTRATE')) {
    const assignment = await repos.executions.findActiveExecutionAssignment(execId, actor.id);
    if (!assignment) throw new DomainError('NOT_FOUND', '未找到评审执行记录');
    if (exec.lifecycleStatus === 'PREPARING') {
      throw new DomainError('FORBIDDEN_ROLE', '评审开始后才能查看客观数据', 403);
    }
  }

  const values = await repos.executions.listExecutionObjectiveValues(execId);
  return buildObjectiveEntryView({
    execution: exec,
    values,
    editable: can(actor, 'EXECUTION_ORCHESTRATE') && isEditable(exec),
  });
}

/**
 * 保存客观数据（业务管理员，路由层已限定角色）：整批校验后逐项覆盖或删除，
 * 审计只记录操作人与评估项，不记数值。
 */
export async function saveExecutionObjective(
  ctx: UseCaseContext,
  input: { execId: string; body: ReqBody<'objectiveValues'> },
): Promise<ObjectiveEntryViewDTO> {
  const { repos, actor, traceId, clientIp } = ctx;
  const execId = String(input.execId);

  return repos.runInTx(async (tx) => {
    const exec = await tx.executions.findExecutionByIdForUpdate(execId);
    if (!exec) throw new DomainError('NOT_FOUND', '未找到评审执行记录');

    const plan = planObjectiveSave({
      execution: exec,
      values: input.body.values,
      actorId: actor.id,
    });
    if (plan.upserts.length > 0) {
      await tx.executions.upsertExecutionObjectiveValues(execId, plan.upserts);
    }
    if (plan.deleteItemIds.length > 0) {
      await tx.executions.deleteExecutionObjectiveValues(execId, plan.deleteItemIds);
    }

    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actor.platformRole,
      action: 'OBJECTIVE_DATA_SAVED',
      targetType: 'REVIEW_EXECUTION',
      targetId: execId,
      diffSnapshot: {
        itemIds: plan.itemIds,
        clearedItemIds: plan.deleteItemIds,
      },
      clientIp,
    });

    const values = await tx.executions.listExecutionObjectiveValues(execId);
    return buildObjectiveEntryView({ execution: exec, values, editable: true });
  });
}

/**
 * 按新快照重算一个筹备期节点的已有录入：保留的项覆盖写回（沿用原录入人与时间），
 * 不再适用的项删除。返回被清除的评估项。
 */
export async function recomputeExecutionObjective(
  tx: RepositoryBundle,
  executionId: string,
  schema: HybridRubricSchemaDTO,
): Promise<string[]> {
  const rows = await tx.executions.listExecutionObjectiveValues(executionId);
  if (rows.length === 0) return [];
  const { kept, clearedItemIds } = recomputeObjectiveRows(schema, rows);
  if (kept.length > 0) await tx.executions.upsertExecutionObjectiveValues(executionId, kept);
  if (clearedItemIds.length > 0) {
    await tx.executions.deleteExecutionObjectiveValues(executionId, clearedItemIds);
  }
  return clearedItemIds;
}

/**
 * 新建执行节点时带出客观数据：取同一评审项最近一个有录入的节点（含已撤回节点），
 * 按新节点快照重算后写入；不适用于新快照的项不带出。返回带出的项数。
 */
export async function carryForwardObjective(
  tx: RepositoryBundle,
  params: {
    newExecutionId: string;
    schema: HybridRubricSchemaDTO;
    previousExecutions: ReviewExecution[];
  },
): Promise<number> {
  const candidates = params.previousExecutions
    .filter((e) => e.id !== params.newExecutionId)
    .sort((a, b) => b.sequenceNo - a.sequenceNo);
  for (const prev of candidates) {
    const rows = await tx.executions.listExecutionObjectiveValues(prev.id);
    if (rows.length === 0) continue;
    const { kept } = recomputeObjectiveRows(params.schema, rows);
    if (kept.length > 0) {
      await tx.executions.upsertExecutionObjectiveValues(params.newExecutionId, kept);
    }
    return kept.length;
  }
  return 0;
}
