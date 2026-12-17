import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { UpdateBuilder } from '../update-builder.ts';
import type { ActivityRepository } from '../../../../domain/src/ports/activities.ts';
import { mapActivityRow } from './row-mappers.ts';

/** 活动（评审项）的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createActivityRepositories(db: DbClient): { activities: ActivityRepository } {
  const activities: ActivityRepository = {
    async listActivitiesByProject(projectId) {
      const rows = db
        .prepare(
          `SELECT * FROM activity
           WHERE project_id = ?
           ORDER BY stage_order ASC, sort_order ASC, created_at ASC`,
        )
        .all(projectId) as Array<Record<string, any>>;
      return rows.map(mapActivityRow);
    },

    async findActivityById(activityId) {
      const row = db.prepare(`SELECT * FROM activity WHERE id = ?`).get(activityId) as
        | Record<string, any>
        | undefined;
      return row ? mapActivityRow(row) : undefined;
    },

    async findActivityByIdForUpdate(activityId) {
      return activities.findActivityById(activityId);
    },

    async createActivity(input) {
      db.prepare(
        `INSERT INTO activity
          (id, project_id, activity_type, stage_code, stage_name, stage_order, title, description, sort_order, depends_on_activity_id, materials_json, status, created_by, review_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
      ).run(
        input.id,
        input.projectId,
        input.activityType,
        input.stageCode,
        input.stageName,
        input.stageOrder,
        input.title,
        input.description ?? null,
        input.sortOrder,
        input.dependsOnActivityId ?? null,
        JSON.stringify(input.materials ?? []),
        input.createdBy,
        input.reviewId ?? null,
      );
    },

    async listActivitiesByReview(reviewId) {
      const rows = db
        .prepare(
          `SELECT a.* FROM activity a
           JOIN project p ON p.id = a.project_id
           WHERE a.review_id = ?
           ORDER BY p.project_code ASC`,
        )
        .all(reviewId) as Array<Record<string, any>>;
      return rows.map(mapActivityRow);
    },

    async deleteUnstartedActivity(activityId) {
      db.prepare(
        `DELETE FROM review_execution_expert
         WHERE execution_id IN (SELECT id FROM review_execution WHERE activity_id = ?)`,
      ).run(activityId);
      db.prepare(`DELETE FROM review_execution WHERE activity_id = ?`).run(activityId);
      db.prepare(`DELETE FROM review_activity_spec WHERE activity_id = ?`).run(activityId);
      db.prepare(`DELETE FROM activity WHERE id = ?`).run(activityId);
    },

    async updateActivity(activityId, patch) {
      const update = new UpdateBuilder('sqlite', 'activity')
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
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async updateActivityProjection(activityId, status, currentExecutionId) {
      db.prepare(
        `UPDATE activity SET status = ?, current_execution_id = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(status, currentExecutionId, activityId);
    },
  };

  return { activities };
}
