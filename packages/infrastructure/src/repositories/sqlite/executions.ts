import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { ExecutionLifecycleStatus } from '../../../../domain/src/review/types.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import { UpdateBuilder } from '../update-builder.ts';
import type {
  AdminExecutionTodo,
  ExecutionAssignmentWithUser,
  ExecutionSubmissionWithUser,
  MyScoringExecutionTodo,
  ReviewExecutionRepository,
} from '../../../../domain/src/ports/executions.ts';
import { EXECUTION_SUMMARY_COLUMNS } from '../columns.ts';
import {
  mapReviewSpecRow,
  mapExecutionSummaryRow,
  mapExecutionRow,
  mapAssignmentRow,
  mapSubmissionRow,
  mapObjectiveRow,
} from './row-mappers.ts';
import { selectByIds } from './select-by-ids.ts';

type Row = Record<string, any>;

/** 执行节点、专家分派、评分提交与客观项的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createExecutionRepositories(db: DbClient): {
  executions: ReviewExecutionRepository;
} {
  const executions: ReviewExecutionRepository = {
    async findReviewSpec(activityId) {
      const row = db
        .prepare(`SELECT id, rubric_baseline_id, updated_at FROM review_item WHERE id = ?`)
        .get(activityId) as Row | undefined;
      return row ? mapReviewSpecRow(row) : undefined;
    },

    async listReviewSpecsByActivityIds(activityIds) {
      return selectByIds(
        db,
        activityIds,
        (ph) => `SELECT id, rubric_baseline_id, updated_at FROM review_item WHERE id IN (${ph})`,
      ).map(mapReviewSpecRow);
    },

    async upsertReviewSpec(spec) {
      db.prepare(
        `UPDATE review_item SET rubric_baseline_id = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(spec.rubricBaselineId ?? null, spec.activityId);
    },

    async listExecutionsByActivity(activityId) {
      const rows = db
        .prepare(
          `SELECT * FROM review_execution WHERE review_item_id = ? ORDER BY sequence_no ASC, depth ASC, created_at ASC`,
        )
        .all(activityId) as Row[];
      return rows.map(mapExecutionRow);
    },

    async listExecutionsByActivityIds(activityIds) {
      return selectByIds(
        db,
        activityIds,
        (ph) =>
          `SELECT * FROM review_execution WHERE review_item_id IN (${ph}) ORDER BY review_item_id ASC, sequence_no ASC, depth ASC, created_at ASC`,
      ).map(mapExecutionRow);
    },

    async listExecutionSummariesByActivityIds(activityIds) {
      return selectByIds(
        db,
        activityIds,
        (ph) =>
          `SELECT ${EXECUTION_SUMMARY_COLUMNS.join(', ')} FROM review_execution WHERE review_item_id IN (${ph}) ORDER BY review_item_id ASC, sequence_no ASC, depth ASC, created_at ASC`,
      ).map(mapExecutionSummaryRow);
    },

    async findExecutionById(executionId) {
      const row = db.prepare(`SELECT * FROM review_execution WHERE id = ?`).get(executionId) as
        | Row
        | undefined;
      return row ? mapExecutionRow(row) : undefined;
    },

    async findExecutionByIdForUpdate(executionId) {
      return executions.findExecutionById(executionId);
    },

    async createExecutionWithExperts(input) {
      const e = input.execution;
      db.prepare(
        `INSERT INTO review_execution
          (id, review_item_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked,
           rubric_baseline_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        e.id,
        e.activityId,
        e.parentExecutionId,
        e.depth,
        e.sequenceNo,
        e.lifecycleStatus,
        e.outcome ?? null,
        e.isRevoked ? 1 : 0,
        e.rubricBaselineId ?? null,
        JSON.stringify(e.rubricSnapshot),
        e.sopSnapshot ?? '',
        JSON.stringify(e.materialsSnapshot ?? []),
        e.scoreCap ?? null,
        e.createdBy,
      );

      const insExp = db.prepare(
        `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
         VALUES (?, ?, ?, ?, 'ASSIGNED', ?)`,
      );
      for (const exp of input.experts) {
        insExp.run(exp.id, e.id, exp.userId, exp.assignMode, exp.assignedBy);
      }
    },

    async updatePreparingExecution(executionId, patch) {
      const update = new UpdateBuilder('sqlite', 'review_execution')
        .set('rubric_baseline_id', patch.rubricBaselineId)
        .setJson('rubric_snapshot_json', patch.rubricSnapshot)
        .set('sop_snapshot', patch.sopSnapshot)
        .setJson('materials_snapshot_json', patch.materialsSnapshot)
        .set('score_cap', patch.scoreCap);
      if (update.hasChanges) {
        const statement = update.buildById(executionId, {
          extraWhereSql: "lifecycle_status = 'PREPARING'",
        });
        db.prepare(statement.sql).run(...(statement.args as any[]));
      }

      if (patch.experts !== undefined) {
        db.prepare(`DELETE FROM review_execution_expert WHERE execution_id = ?`).run(executionId);
        const insExp = db.prepare(
          `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
           VALUES (?, ?, ?, ?, 'ASSIGNED', ?)`,
        );
        for (const exp of patch.experts) {
          insExp.run(exp.id, executionId, exp.userId, exp.assignMode, exp.assignedBy);
        }
      }
    },

    async startExecution(executionId, snapshot) {
      db.prepare(
        `UPDATE review_execution
         SET lifecycle_status = 'SCORING',
             rubric_snapshot_json = ?,
             sop_snapshot = ?,
             materials_snapshot_json = ?,
             updated_at = datetime('now')
         WHERE id = ? AND lifecycle_status = 'PREPARING'`,
      ).run(
        JSON.stringify(snapshot.rubricSnapshot),
        snapshot.sopSnapshot,
        JSON.stringify(snapshot.materialsSnapshot),
        executionId,
      );
    },

    async listExecutionAssignments(executionId) {
      const rows = db
        .prepare(
          `SELECT * FROM review_execution_expert WHERE execution_id = ? ORDER BY assigned_at ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map(mapAssignmentRow);
    },

    async listExecutionAssignmentsWithUsers(executionId) {
      const rows = db
        .prepare(
          `SELECT ee.*, u.username, u.display_name, u.dept_code, u.industry_code
           FROM review_execution_expert ee
           JOIN sys_user u ON u.id = ee.user_id
           WHERE ee.execution_id = ?
           ORDER BY ee.assigned_at ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map((r): ExecutionAssignmentWithUser => ({
        ...mapAssignmentRow(r),
        username: r.username,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
      }));
    },

    async findActiveExecutionAssignment(executionId, userId) {
      const row = db
        .prepare(
          `SELECT * FROM review_execution_expert
           WHERE execution_id = ? AND user_id = ? AND status = 'ASSIGNED'`,
        )
        .get(executionId, userId) as Record<string, any> | undefined;
      return row ? mapAssignmentRow(row) : undefined;
    },

    async listAssignmentsByExecutionIds(executionIds) {
      return selectByIds(
        db,
        executionIds,
        (ph) =>
          `SELECT * FROM review_execution_expert
           WHERE execution_id IN (${ph}) ORDER BY assigned_at ASC`,
      ).map(mapAssignmentRow);
    },

    async listActiveAssignmentsByExecutionIds(executionIds) {
      return selectByIds(
        db,
        executionIds,
        (ph) =>
          `SELECT * FROM review_execution_expert
           WHERE execution_id IN (${ph}) AND status = 'ASSIGNED'`,
      ).map(mapAssignmentRow);
    },

    async replaceExecutionExpert(params) {
      db.prepare(
        `UPDATE review_execution_expert
         SET status = 'REPLACED', replaced_by_user_id = ?, replace_reason = ?
         WHERE id = ?`,
      ).run(params.newUserId, params.reason, params.oldAssignmentId);

      db.prepare(
        `INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
         VALUES (?, ?, ?, 'REPLACEMENT', 'ASSIGNED', ?)
         ON CONFLICT (execution_id, user_id) DO UPDATE SET
           assign_mode = 'REPLACEMENT',
           status = 'ASSIGNED',
           replaced_by_user_id = NULL,
           replace_reason = NULL,
           assigned_by = excluded.assigned_by,
           assigned_at = datetime('now')`,
      ).run(params.newAssignmentId, params.executionId, params.newUserId, params.actorId);
    },

    async listExecutionSubmissions(executionId) {
      const rows = db
        .prepare(
          `SELECT * FROM review_submission WHERE execution_id = ? ORDER BY submitted_at ASC, id ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map(mapSubmissionRow);
    },

    async listExecutionSubmissionsWithUsers(executionId) {
      const rows = db
        .prepare(
          `SELECT s.*, u.username, u.display_name, u.dept_code, u.industry_code
           FROM review_submission s
           JOIN sys_user u ON u.id = s.expert_id
           WHERE s.execution_id = ?
           ORDER BY s.submitted_at ASC, s.id ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map((r): ExecutionSubmissionWithUser => ({
        ...mapSubmissionRow(r),
        username: r.username,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
      }));
    },

    async findExecutionSubmission(executionId, expertId) {
      const row = db
        .prepare(`SELECT * FROM review_submission WHERE execution_id = ? AND expert_id = ?`)
        .get(executionId, expertId) as Record<string, any> | undefined;
      return row ? mapSubmissionRow(row) : undefined;
    },

    async listSubmissionsByExecutionIds(executionIds) {
      return selectByIds(
        db,
        executionIds,
        (ph) =>
          `SELECT * FROM review_submission
           WHERE execution_id IN (${ph}) ORDER BY submitted_at ASC, id ASC`,
      ).map(mapSubmissionRow);
    },

    async upsertExecutionSubmission(input) {
      db.prepare(
        `INSERT INTO review_submission
           (id, execution_id, expert_id, score_json, overall_comment, submission_mode, sheet_file_json, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT (execution_id, expert_id) DO UPDATE SET
           score_json = excluded.score_json,
           overall_comment = excluded.overall_comment,
           submission_mode = excluded.submission_mode,
           sheet_file_json = excluded.sheet_file_json,
           submitted_at = datetime('now')`,
      ).run(
        input.id,
        input.executionId,
        input.expertId,
        JSON.stringify(input.score),
        input.overallComment ?? '',
        input.mode ?? 'ONLINE',
        input.sheetFile ? JSON.stringify(input.sheetFile) : null,
      );
    },

    async listExecutionObjectiveValues(executionId) {
      const rows = db
        .prepare(
          `SELECT o.*, u.display_name AS entered_by_name
           FROM review_execution_objective o
           LEFT JOIN sys_user u ON u.id = o.entered_by
           WHERE o.execution_id = ?
           ORDER BY o.item_id ASC`,
        )
        .all(executionId) as Array<Record<string, any>>;
      return rows.map(mapObjectiveRow);
    },

    async upsertExecutionObjectiveValues(executionId, rows) {
      const stmt = db.prepare(
        `INSERT INTO review_execution_objective
           (execution_id, item_id, not_applicable, target_count, actual_count, result_score, result_passed, comment, entered_by, entered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
         ON CONFLICT (execution_id, item_id) DO UPDATE SET
           not_applicable = excluded.not_applicable,
           target_count = excluded.target_count,
           actual_count = excluded.actual_count,
           result_score = excluded.result_score,
           result_passed = excluded.result_passed,
           comment = excluded.comment,
           entered_by = excluded.entered_by,
           entered_at = excluded.entered_at`,
      );
      for (const r of rows) {
        stmt.run(
          executionId,
          r.itemId,
          r.notApplicable ? 1 : 0,
          r.target,
          r.actual,
          r.resultScore,
          r.resultPassed === null ? null : r.resultPassed ? 1 : 0,
          r.comment,
          r.enteredBy,
          r.enteredAt ?? null,
        );
      }
    },

    async deleteExecutionObjectiveValues(executionId, itemIds) {
      if (itemIds.length === 0) return;
      const placeholders = itemIds.map(() => '?').join(', ');
      db.prepare(
        `DELETE FROM review_execution_objective WHERE execution_id = ? AND item_id IN (${placeholders})`,
      ).run(executionId, ...itemIds);
    },

    async completeExecution(executionId, params) {
      const overall = params.overallScore;
      db.prepare(
        `UPDATE review_execution
         SET lifecycle_status = 'COMPLETED',
             outcome = ?,
             submitted_expert_count = ?,
             total_score = ?,
             final_score = ?,
             is_capped = ?,
             overall_score_json = ?,
             summary_comment = ?,
             completed_by = ?,
             completed_at = datetime('now'),
             updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        overall.outcome,
        params.submittedExpertCount,
        overall.totalScore ?? null,
        overall.finalScore ?? null,
        overall.capped ? 1 : 0,
        JSON.stringify(overall),
        params.summaryComment ?? null,
        params.completedBy,
        executionId,
      );
    },

    async revokeOrAbortExecution(executionId, params) {
      const abortedJson = params.overallScore ? JSON.stringify(params.overallScore) : null;
      db.prepare(
        `UPDATE review_execution
         SET lifecycle_status = ?,
             outcome = ?,
             is_revoked = 1,
             revoke_reason = ?,
             revoked_by = ?,
             revoked_at = datetime('now'),
             submitted_expert_count = COALESCE(?, submitted_expert_count),
             overall_score_json = COALESCE(?, overall_score_json),
             updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        params.lifecycleStatus,
        params.outcome,
        params.reason,
        params.revokedBy,
        params.submittedExpertCount ?? null,
        abortedJson,
        executionId,
      );
    },

    async confirmExecution(executionId, p) {
      db.prepare(
        `UPDATE review_execution SET confirm_basis = ?, confirm_material_refs_json = ?, confirm_note = ?, confirmed_by = ?, confirmed_at = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(
        p.confirmBasis,
        JSON.stringify(p.confirmMaterials),
        p.confirmNote,
        p.confirmedBy,
        p.confirmedAt,
        executionId,
      );
    },

    async listMyScoringExecutions(userId) {
      const rows = db
        .prepare(
          `SELECT e.id AS execution_id, e.review_item_id AS activity_id, r.title AS activity_title,
                  p.id AS project_id, p.name AS project_name, p.project_code,
                  sd.name AS stage_name, e.depth, e.score_cap,
                  s.submitted_at
           FROM review_execution_expert ee
           JOIN review_execution e ON e.id = ee.execution_id
           JOIN review_item a ON a.id = e.review_item_id
           JOIN review r ON r.id = a.review_id
           JOIN stage_definition sd ON sd.stage_code = r.stage_code
           JOIN project p ON p.id = a.project_id
           LEFT JOIN review_submission s ON s.execution_id = e.id AND s.expert_id = ?
           WHERE ee.user_id = ? AND ee.status = 'ASSIGNED' AND e.lifecycle_status = 'SCORING' AND e.is_revoked = 0
           ORDER BY e.created_at DESC`,
        )
        .all(userId, userId) as Array<Record<string, any>>;

      return rows.map((r): MyScoringExecutionTodo => ({
        executionId: r.execution_id,
        activityId: r.activity_id,
        activityTitle: r.activity_title,
        projectId: r.project_id,
        projectName: r.project_name,
        projectCode: r.project_code,
        stageName: r.stage_name,
        depth: Number(r.depth),
        scoreCap: r.score_cap === null || r.score_cap === undefined ? null : Number(r.score_cap),
        submitted: !!r.submitted_at,
        submittedAt: sqliteTimeToIso(r.submitted_at),
      }));
    },

    async listInFlightExecutionsForAdmin() {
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
    },
  };

  return { executions };
}
