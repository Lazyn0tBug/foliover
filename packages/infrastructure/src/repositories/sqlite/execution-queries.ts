import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { AdminExecutionTodo } from '../../../../domain/src/ports/executions.ts';
import type { ExecutionLifecycleStatus } from '../../../../domain/src/review/types.ts';
import { selectByIds } from './select-by-ids.ts';

/** 批量查询已完成评审确认的执行 ID 列表 */
export function listConfirmedExecutionIdsSqlite(
  db: DbClient,
  executionIds: readonly string[],
): string[] {
  return selectByIds(
    db,
    executionIds,
    (ph) => `SELECT id FROM review_execution WHERE id IN (${ph}) AND confirmed_at IS NOT NULL`,
  ).map((r) => String(r.id));
}

/** 业务管理员在途评审执行待办列表 */
export function listInFlightExecutionsForAdminSqlite(db: DbClient): AdminExecutionTodo[] {
  const rows = db
    .prepare(
      `SELECT e.id AS execution_id, e.review_item_id AS activity_id, r.title AS activity_title,
              p.id AS project_id, p.name AS project_name, sd.name AS stage_name,
              e.depth, e.lifecycle_status,
              (SELECT COUNT(*) FROM review_execution_expert ee WHERE ee.execution_id = e.id AND ee.status = 'ASSIGNED') AS expert_total,
              (SELECT COUNT(*) FROM review_submission s
                 JOIN review_execution_expert x
                   ON x.execution_id = s.execution_id AND x.user_id = s.expert_id AND x.status = 'ASSIGNED'
                WHERE s.execution_id = e.id) AS expert_submitted
       FROM review_execution e
       JOIN review_item a ON a.id = e.review_item_id
       JOIN review r ON r.id = a.review_id
       JOIN stage_definition sd ON sd.stage_code = r.stage_code
       JOIN project p ON p.id = a.project_id
       WHERE e.lifecycle_status IN ('PREPARING', 'SCORING') AND e.is_revoked = 0
       ORDER BY e.created_at DESC`,
    )
    .all() as Array<Record<string, any>>;

  return rows.map((r): AdminExecutionTodo => ({
    executionId: r.execution_id,
    activityId: r.activity_id,
    activityTitle: r.activity_title,
    projectId: r.project_id,
    projectName: r.project_name,
    stageName: r.stage_name,
    depth: Number(r.depth),
    lifecycleStatus: r.lifecycle_status as ExecutionLifecycleStatus,
    expertTotal: Number(r.expert_total ?? 0),
    expertSubmitted: Number(r.expert_submitted ?? 0),
  }));
}
