import type { Sql } from 'postgres';
import { UpdateBuilder } from '../update-builder.ts';
import type { ActivityRepository } from '../../../../domain/src/ports/repository-context.ts';
import { mapActivityRow } from './row-mappers.ts';

/** 活动（评审项）的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createActivityRepositories(q: Sql): { activities: ActivityRepository } {
  const activities: ActivityRepository = {
    async listActivitiesByProject(projectId) {
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM activity
        WHERE project_id = ${projectId}
        ORDER BY stage_order ASC, sort_order ASC, created_at ASC
      `;
      return rows.map(mapActivityRow);
    },

    async findActivityById(activityId) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM activity WHERE id = ${activityId}`;
      return rows[0] ? mapActivityRow(rows[0]) : undefined;
    },

    async findActivityByIdForUpdate(activityId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM activity WHERE id = ${activityId} FOR UPDATE`;
      return rows[0] ? mapActivityRow(rows[0]) : undefined;
    },

    async createActivity(input) {
      await q`
        INSERT INTO activity
          (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by, review_id)
        VALUES (${input.id}, ${input.projectId}, ${input.activityType}, ${input.stageCode}, ${input.stageName}, ${input.stageOrder}, ${input.title}, ${input.description ?? null}, ${input.sortOrder}, ${input.dependsOnActivityId ?? null}, ${q.json((input.materials ?? []) as any)}, 'PENDING', ${input.createdBy}, ${input.reviewId ?? null})
      `;
    },

    async listActivitiesByReview(reviewId) {
      const rows = await q<Record<string, any>[]>`
        SELECT a.* FROM activity a
        JOIN project p ON p.id = a.project_id
        WHERE a.review_id = ${reviewId}
        ORDER BY p.project_code ASC
      `;
      return rows.map(mapActivityRow);
    },

    async deleteUnstartedActivity(activityId) {
      await q`
        DELETE FROM review_execution_expert
        WHERE execution_id IN (SELECT id FROM review_execution WHERE activity_id = ${activityId})
      `;
      await q`DELETE FROM review_execution WHERE activity_id = ${activityId}`;
      await q`DELETE FROM review_activity_spec WHERE activity_id = ${activityId}`;
      await q`DELETE FROM activity WHERE id = ${activityId}`;
    },

    async updateActivity(activityId, patch) {
      const update = new UpdateBuilder('postgres', 'activity')
        .set('title', patch.title)
        .set('description', patch.description)
        .set('stage_code', patch.stageCode)
        .set('stage_name', patch.stageName)
        .set('stage_order', patch.stageOrder)
        .set('sort_order', patch.sortOrder)
        .set('depends_on_activity_id', patch.dependsOnActivityId)
        .setJson('materials_json', patch.materials);
      if (!update.hasChanges) return;
      const statement = update.buildById(activityId);
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async updateActivityProjection(activityId, status, currentExecutionId) {
      await q`
        UPDATE activity
        SET status = ${status}, current_execution_id = ${currentExecutionId}, updated_at = NOW()
        WHERE id = ${activityId}
      `;
    },
  };

  return { activities };
}
