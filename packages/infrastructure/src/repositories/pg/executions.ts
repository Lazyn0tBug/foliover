import type { Sql } from 'postgres';
import { UpdateBuilder } from '../update-builder.ts';
import { EXECUTION_SUMMARY_COLUMNS } from '../columns.ts';
import { toIsoString } from '../../../../db/src/pg/converters.ts';
import type { ExecutionLifecycleStatus } from '../../../../domain/src/review/types.ts';
import type {
  AdminExecutionTodo,
  ExecutionAssignmentWithUser,
  ExecutionSubmissionWithUser,
  MyScoringExecutionTodo,
  ReviewExecutionRepository,
} from '../../../../domain/src/ports/executions.ts';
import {
  mapReviewSpecRow,
  mapExecutionSummaryRow,
  mapExecutionRow,
  mapAssignmentRow,
  mapSubmissionRow,
  mapObjectiveRow,
} from './row-mappers.ts';

/** 执行节点、专家分派、评分提交与客观项的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createExecutionRepositories(q: Sql): { executions: ReviewExecutionRepository } {
  const executions: ReviewExecutionRepository = {
    async findReviewSpec(activityId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT id, rubric_baseline_id, updated_at FROM review_item WHERE id = ${activityId}`;
      return rows[0] ? mapReviewSpecRow(rows[0]) : undefined;
    },

    async listReviewSpecsByActivityIds(activityIds) {
      if (activityIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT id, rubric_baseline_id, updated_at FROM review_item
        WHERE id = ANY(${[...new Set(activityIds)]}::uuid[])
      `;
      return rows.map(mapReviewSpecRow);
    },

    async upsertReviewSpec(spec) {
      await q`
        UPDATE review_item
        SET rubric_baseline_id = ${spec.rubricBaselineId ?? null}, updated_at = NOW()
        WHERE id = ${spec.activityId}
      `;
    },

    async listExecutionsByActivity(activityId) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_execution
        WHERE review_item_id = ${activityId}
        ORDER BY sequence_no ASC, depth ASC, created_at ASC
      `;
      return rows.map(mapExecutionRow);
    },

    async listExecutionsByActivityIds(activityIds) {
      if (activityIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_execution
        WHERE review_item_id = ANY(${[...new Set(activityIds)]}::uuid[])
        ORDER BY review_item_id ASC, sequence_no ASC, depth ASC, created_at ASC
      `;
      return rows.map(mapExecutionRow);
    },

    async listExecutionSummariesByActivityIds(activityIds) {
      if (activityIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT ${q(EXECUTION_SUMMARY_COLUMNS)} FROM review_execution
        WHERE review_item_id = ANY(${[...new Set(activityIds)]}::uuid[])
        ORDER BY review_item_id ASC, sequence_no ASC, depth ASC, created_at ASC
      `;
      return rows.map(mapExecutionSummaryRow);
    },

    async findExecutionById(executionId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM review_execution WHERE id = ${executionId}`;
      return rows[0] ? mapExecutionRow(rows[0]) : undefined;
    },

    async findExecutionByIdForUpdate(executionId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM review_execution WHERE id = ${executionId} FOR UPDATE`;
      return rows[0] ? mapExecutionRow(rows[0]) : undefined;
    },

    async listConfirmedExecutionIds(executionIds) {
      const unique = [...new Set(executionIds)];
      if (unique.length === 0) return [];
      const rows = await q<Array<{ id: string }>>`
        SELECT id::text AS id FROM review_execution
        WHERE id::text = ANY(${unique}::text[]) AND confirmed_at IS NOT NULL
      `;
      return rows.map((r) => r.id);
    },

    async createExecutionWithExperts(input) {
      const e = input.execution;
      await q`
        INSERT INTO review_execution
          (id, review_item_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked,
           rubric_baseline_id, rubric_snapshot_json, sop_snapshot, materials_snapshot_json, score_cap, created_by)
        VALUES (${e.id}, ${e.activityId}, ${e.parentExecutionId}, ${e.depth}, ${e.sequenceNo}, ${e.lifecycleStatus}, ${e.outcome ?? null}, ${e.isRevoked}, ${e.rubricBaselineId ?? null}, ${q.json(e.rubricSnapshot as any)}, ${e.sopSnapshot ?? ''}, ${q.json((e.materialsSnapshot ?? []) as any)}, ${e.scoreCap ?? null}, ${e.createdBy})
      `;
      for (const exp of input.experts) {
        await q`
          INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
          VALUES (${exp.id}, ${e.id}, ${exp.userId}, ${exp.assignMode}, 'ASSIGNED', ${exp.assignedBy})
        `;
      }
    },

    async updatePreparingExecution(executionId, patch) {
      const update = new UpdateBuilder('postgres', 'review_execution')
        .set('rubric_baseline_id', patch.rubricBaselineId)
        .setJson('rubric_snapshot_json', patch.rubricSnapshot)
        .set('sop_snapshot', patch.sopSnapshot)
        .setJson('materials_snapshot_json', patch.materialsSnapshot)
        .set('score_cap', patch.scoreCap);
      if (update.hasChanges) {
        const statement = update.buildById(executionId, {
          extraWhereSql: "lifecycle_status = 'PREPARING'",
        });
        await q.unsafe(statement.sql, statement.args as any[]);
      }

      if (patch.experts !== undefined) {
        await q`DELETE FROM review_execution_expert WHERE execution_id = ${executionId}`;
        for (const exp of patch.experts) {
          await q`
            INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
            VALUES (${exp.id}, ${executionId}, ${exp.userId}, ${exp.assignMode}, 'ASSIGNED', ${exp.assignedBy})
          `;
        }
      }
    },

    async startExecution(executionId, snapshot) {
      await q`
        UPDATE review_execution
        SET lifecycle_status = 'SCORING',
            rubric_snapshot_json = ${q.json(snapshot.rubricSnapshot as any)},
            sop_snapshot = ${snapshot.sopSnapshot},
            materials_snapshot_json = ${q.json(snapshot.materialsSnapshot as any)},
            updated_at = NOW()
        WHERE id = ${executionId} AND lifecycle_status = 'PREPARING'
      `;
    },

    async listExecutionAssignments(executionId) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_execution_expert WHERE execution_id = ${executionId} ORDER BY assigned_at ASC
      `;
      return rows.map(mapAssignmentRow);
    },

    async listExecutionAssignmentsWithUsers(executionId) {
      const rows = await q<Record<string, any>[]>`
        SELECT ee.*, u.username, u.display_name, u.dept_code, u.industry_code
        FROM review_execution_expert ee
        JOIN sys_user u ON u.id = ee.user_id
        WHERE ee.execution_id = ${executionId}
        ORDER BY ee.assigned_at ASC
      `;
      return rows.map((r): ExecutionAssignmentWithUser => ({
        ...mapAssignmentRow(r),
        username: r.username,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
      }));
    },

    async findActiveExecutionAssignment(executionId, userId) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_execution_expert
        WHERE execution_id = ${executionId} AND user_id = ${userId} AND status = 'ASSIGNED'
      `;
      return rows[0] ? mapAssignmentRow(rows[0]) : undefined;
    },

    async listAssignmentsByExecutionIds(executionIds) {
      if (executionIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_execution_expert
        WHERE execution_id = ANY(${[...new Set(executionIds)]}::uuid[])
        ORDER BY assigned_at ASC
      `;
      return rows.map(mapAssignmentRow);
    },

    async listActiveAssignmentsByExecutionIds(executionIds) {
      if (executionIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_execution_expert
        WHERE execution_id = ANY(${[...new Set(executionIds)]}::uuid[]) AND status = 'ASSIGNED'
      `;
      return rows.map(mapAssignmentRow);
    },

    async replaceExecutionExpert(params) {
      await q`
        UPDATE review_execution_expert
        SET status = 'REPLACED', replaced_by_user_id = ${params.newUserId}, replace_reason = ${params.reason}
        WHERE id = ${params.oldAssignmentId}
      `;
      await q`
        INSERT INTO review_execution_expert (id, execution_id, user_id, assign_mode, status, assigned_by)
        VALUES (${params.newAssignmentId}, ${params.executionId}, ${params.newUserId}, 'REPLACEMENT', 'ASSIGNED', ${params.actorId})
        ON CONFLICT (execution_id, user_id) DO UPDATE SET
          assign_mode = 'REPLACEMENT',
          status = 'ASSIGNED',
          replaced_by_user_id = NULL,
          replace_reason = NULL,
          assigned_by = EXCLUDED.assigned_by,
          assigned_at = NOW()
      `;
    },

    async listExecutionSubmissions(executionId) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_submission WHERE execution_id = ${executionId}
        ORDER BY submitted_at ASC, id ASC
      `;
      return rows.map(mapSubmissionRow);
    },

    async listExecutionSubmissionsWithUsers(executionId) {
      const rows = await q<Record<string, any>[]>`
        SELECT s.*, u.username, u.display_name, u.dept_code, u.industry_code
        FROM review_submission s
        JOIN sys_user u ON u.id = s.expert_id
        WHERE s.execution_id = ${executionId}
        ORDER BY s.submitted_at ASC, s.id ASC
      `;
      return rows.map((r): ExecutionSubmissionWithUser => ({
        ...mapSubmissionRow(r),
        username: r.username,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
      }));
    },

    async findExecutionSubmission(executionId, expertId) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_submission
        WHERE execution_id = ${executionId} AND expert_id = ${expertId}
      `;
      return rows[0] ? mapSubmissionRow(rows[0]) : undefined;
    },

    async listSubmissionsByExecutionIds(executionIds) {
      if (executionIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review_submission
        WHERE execution_id = ANY(${[...new Set(executionIds)]}::uuid[])
        ORDER BY submitted_at ASC, id ASC
      `;
      return rows.map(mapSubmissionRow);
    },

    async upsertExecutionSubmission(input) {
      await q`
        INSERT INTO review_submission
          (id, execution_id, expert_id, score_json, overall_comment, submission_mode, sheet_file_json, submitted_at)
        VALUES (
          ${input.id},
          ${input.executionId},
          ${input.expertId},
          ${q.json(input.score as any)},
          ${input.overallComment ?? ''},
          ${input.mode ?? 'ONLINE'},
          ${input.sheetFile ? q.json(input.sheetFile as any) : null},
          NOW()
        )
        ON CONFLICT (execution_id, expert_id) DO UPDATE SET
          score_json = EXCLUDED.score_json,
          overall_comment = EXCLUDED.overall_comment,
          submission_mode = EXCLUDED.submission_mode,
          sheet_file_json = EXCLUDED.sheet_file_json,
          submitted_at = NOW()
      `;
    },

    async listExecutionObjectiveValues(executionId) {
      const rows = await q<Record<string, any>[]>`
        SELECT o.*, u.display_name AS entered_by_name
        FROM review_execution_objective o
        LEFT JOIN sys_user u ON u.id = o.entered_by
        WHERE o.execution_id = ${executionId}
        ORDER BY o.item_id ASC
      `;
      return rows.map(mapObjectiveRow);
    },

    async upsertExecutionObjectiveValues(executionId, rows) {
      for (const r of rows) {
        await q`
          INSERT INTO review_execution_objective
            (execution_id, item_id, not_applicable, target_count, actual_count, result_score, result_passed, comment, entered_by, entered_at)
          VALUES (${executionId}, ${r.itemId}, ${r.notApplicable}, ${r.target}, ${r.actual}, ${r.resultScore}, ${r.resultPassed}, ${r.comment}, ${r.enteredBy}, COALESCE(${r.enteredAt ?? null}::timestamptz, NOW()))
          ON CONFLICT (execution_id, item_id) DO UPDATE SET
            not_applicable = EXCLUDED.not_applicable,
            target_count = EXCLUDED.target_count,
            actual_count = EXCLUDED.actual_count,
            result_score = EXCLUDED.result_score,
            result_passed = EXCLUDED.result_passed,
            comment = EXCLUDED.comment,
            entered_by = EXCLUDED.entered_by,
            entered_at = EXCLUDED.entered_at
        `;
      }
    },

    async deleteExecutionObjectiveValues(executionId, itemIds) {
      if (itemIds.length === 0) return;
      await q`
        DELETE FROM review_execution_objective
        WHERE execution_id = ${executionId} AND item_id = ANY(${itemIds}::text[])
      `;
    },

    async completeExecution(executionId, params) {
      const overall = params.overallScore;
      await q`
        UPDATE review_execution
        SET lifecycle_status = 'COMPLETED',
            outcome = ${overall.outcome},
            submitted_expert_count = ${params.submittedExpertCount},
            total_score = ${overall.totalScore ?? null},
            final_score = ${overall.finalScore ?? null},
            is_capped = ${overall.capped},
            overall_score_json = ${q.json(overall as any)},
            summary_comment = ${params.summaryComment ?? null},
            completed_by = ${params.completedBy},
            completed_at = NOW(),
            updated_at = NOW()
        WHERE id = ${executionId}
      `;
    },

    async revokeOrAbortExecution(executionId, params) {
      await q`
        UPDATE review_execution
        SET lifecycle_status = ${params.lifecycleStatus},
            outcome = ${params.outcome},
            is_revoked = true,
            revoke_reason = ${params.reason},
            revoked_by = ${params.revokedBy},
            revoked_at = NOW(),
            submitted_expert_count = COALESCE(${params.submittedExpertCount ?? null}, submitted_expert_count),
            overall_score_json = COALESCE(${params.overallScore ? q.json(params.overallScore as any) : null}, overall_score_json),
            updated_at = NOW()
        WHERE id = ${executionId}
      `;
    },

    async confirmExecution(executionId, p) {
      await q`
        UPDATE review_execution
        SET confirm_basis = ${p.confirmBasis},
            confirm_material_refs_json = ${q.json(p.confirmMaterials as any)},
            confirm_note = ${p.confirmNote},
            confirmed_by = ${p.confirmedBy},
            confirmed_at = ${p.confirmedAt},
            updated_at = NOW()
        WHERE id = ${executionId}
      `;
    },

    async listMyScoringExecutions(userId) {
      const rows = await q<Record<string, any>[]>`
        SELECT e.id AS execution_id, e.review_item_id AS activity_id, r.title AS activity_title,
               p.id AS project_id, p.name AS project_name, p.project_code,
               sd.name AS stage_name, e.depth, e.score_cap,
               s.submitted_at
        FROM review_execution_expert ee
        JOIN review_execution e ON e.id = ee.execution_id
        JOIN review_item a ON a.id = e.review_item_id
        JOIN review r ON r.id = a.review_id
        JOIN stage_definition sd ON sd.stage_code = r.stage_code
        JOIN project p ON p.id = a.project_id
        LEFT JOIN review_submission s ON s.execution_id = e.id AND s.expert_id = ${userId}
        WHERE ee.user_id = ${userId} AND ee.status = 'ASSIGNED' AND e.lifecycle_status = 'SCORING' AND e.is_revoked = false
        ORDER BY e.created_at DESC
      `;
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
        submittedAt: toIsoString(r.submitted_at),
      }));
    },

    async listInFlightExecutionsForAdmin() {
      const rows = await q<Record<string, any>[]>`
        SELECT e.id AS execution_id, e.review_item_id AS activity_id, r.title AS activity_title,
               p.id AS project_id, p.name AS project_name, sd.name AS stage_name,
               e.depth, e.lifecycle_status,
               (SELECT COUNT(*)::int FROM review_execution_expert ee WHERE ee.execution_id = e.id AND ee.status = 'ASSIGNED') AS expert_total,
               (SELECT COUNT(*)::int FROM review_submission s
                  JOIN review_execution_expert x
                    ON x.execution_id = s.execution_id AND x.user_id = s.expert_id AND x.status = 'ASSIGNED'
                 WHERE s.execution_id = e.id) AS expert_submitted
        FROM review_execution e
        JOIN review_item a ON a.id = e.review_item_id
        JOIN review r ON r.id = a.review_id
        JOIN stage_definition sd ON sd.stage_code = r.stage_code
        JOIN project p ON p.id = a.project_id
        WHERE e.lifecycle_status IN ('PREPARING', 'SCORING') AND e.is_revoked = false
        ORDER BY e.created_at DESC
      `;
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
