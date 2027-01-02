import type { Sql } from 'postgres';
import type { ActivityRepository } from '../../../../domain/src/ports/activities.ts';
import { mapActivityRow } from './row-mappers.ts';

type Row = Record<string, any>;

/** 评审项（review_item）的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createActivityRepositories(q: Sql): { activities: ActivityRepository } {
  const activities: ActivityRepository = {
    async listActivitiesByProject(projectId) {
      const rows = await q<Row[]>`
        SELECT ri.*, r.title AS title, r.stage_code AS stage_code,
               sd.name AS stage_name, sd.sort_order AS stage_order
        FROM review_item ri
        JOIN review r ON r.id = ri.review_id
        JOIN stage_definition sd ON sd.stage_code = r.stage_code
        WHERE ri.project_id = ${projectId}
        ORDER BY sd.sort_order ASC, ri.created_at ASC
      `;
      return rows.map(mapActivityRow);
    },

    async findActivityById(activityId) {
      const rows = await q<Row[]>`
        SELECT ri.*, r.title AS title, r.stage_code AS stage_code,
               sd.name AS stage_name, sd.sort_order AS stage_order
        FROM review_item ri
        JOIN review r ON r.id = ri.review_id
        JOIN stage_definition sd ON sd.stage_code = r.stage_code
        WHERE ri.id = ${activityId}
      `;
      return rows[0] ? mapActivityRow(rows[0]) : undefined;
    },

    async findActivityByIdForUpdate(activityId) {
      const rows = await q<Row[]>`
        SELECT ri.*, r.title AS title, r.stage_code AS stage_code,
               sd.name AS stage_name, sd.sort_order AS stage_order
        FROM review_item ri
        JOIN review r ON r.id = ri.review_id
        JOIN stage_definition sd ON sd.stage_code = r.stage_code
        WHERE ri.id = ${activityId}
        FOR UPDATE OF ri
      `;
      return rows[0] ? mapActivityRow(rows[0]) : undefined;
    },

    async createActivity(input) {
      if (!input.reviewId) {
        throw new Error('review_item 必须归属一个评审（reviewId 不能为空）');
      }
      const reviewRows = await q<Array<{ task_id: string | null }>>`
        SELECT task_id FROM review WHERE id = ${input.reviewId}`;
      await q`
        INSERT INTO review_item (id, review_id, task_id, project_id, status, created_by)
        VALUES (${input.id}, ${input.reviewId}, ${reviewRows[0]?.task_id ?? null}, ${input.projectId}, 'PENDING', ${input.createdBy})
      `;
    },

    async listActivitiesByReview(reviewId) {
      const rows = await q<Row[]>`
        SELECT ri.*, r.title AS title, r.stage_code AS stage_code,
               sd.name AS stage_name, sd.sort_order AS stage_order
        FROM review_item ri
        JOIN review r ON r.id = ri.review_id
        JOIN stage_definition sd ON sd.stage_code = r.stage_code
        JOIN project p ON p.id = ri.project_id
        WHERE ri.review_id = ${reviewId}
        ORDER BY p.project_code ASC
      `;
      return rows.map(mapActivityRow);
    },

    async listActivitiesByReviews(reviewIds) {
      const unique = [...new Set(reviewIds)];
      if (unique.length === 0) return [];
      const rows = await q<Row[]>`
        SELECT ri.*, r.title AS title, r.stage_code AS stage_code,
               sd.name AS stage_name, sd.sort_order AS stage_order
        FROM review_item ri
        JOIN review r ON r.id = ri.review_id
        JOIN stage_definition sd ON sd.stage_code = r.stage_code
        JOIN project p ON p.id = ri.project_id
        WHERE ri.review_id = ANY(${unique}::uuid[])
        ORDER BY ri.review_id ASC, p.project_code ASC
      `;
      return rows.map(mapActivityRow);
    },

    async deleteUnstartedActivity(activityId) {
      await q`
        DELETE FROM review_execution_expert
        WHERE execution_id IN (SELECT id FROM review_execution WHERE review_item_id = ${activityId})
      `;
      await q`DELETE FROM review_execution WHERE review_item_id = ${activityId}`;
      await q`DELETE FROM review_item WHERE id = ${activityId}`;
    },

    async updateActivityProjection(activityId, status, currentExecutionId) {
      await q`
        UPDATE review_item
        SET status = ${status}, current_execution_id = ${currentExecutionId}, updated_at = NOW()
        WHERE id = ${activityId}
      `;
    },
  };

  return { activities };
}
