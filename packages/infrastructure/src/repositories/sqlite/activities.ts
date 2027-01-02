import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { ActivityRepository } from '../../../../domain/src/ports/activities.ts';
import { mapActivityRow } from './row-mappers.ts';
import { selectByIds } from './select-by-ids.ts';

type Row = Record<string, any>;

const SELECT_REVIEW_ITEM = `
  SELECT ri.*, r.title AS title, r.stage_code AS stage_code,
         sd.name AS stage_name, sd.sort_order AS stage_order
  FROM review_item ri
  JOIN review r ON r.id = ri.review_id
  JOIN stage_definition sd ON sd.stage_code = r.stage_code`;

/** 评审项（review_item）的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createActivityRepositories(db: DbClient): { activities: ActivityRepository } {
  const activities: ActivityRepository = {
    async listActivitiesByProject(projectId) {
      const rows = db
        .prepare(
          `${SELECT_REVIEW_ITEM}
           WHERE ri.project_id = ?
           ORDER BY sd.sort_order ASC, ri.created_at ASC`,
        )
        .all(projectId) as Row[];
      return rows.map(mapActivityRow);
    },

    async findActivityById(activityId) {
      const row = db.prepare(`${SELECT_REVIEW_ITEM} WHERE ri.id = ?`).get(activityId) as
        | Row
        | undefined;
      return row ? mapActivityRow(row) : undefined;
    },

    async findActivityByIdForUpdate(activityId) {
      return activities.findActivityById(activityId);
    },

    async createActivity(input) {
      if (!input.reviewId) {
        throw new Error('review_item 必须归属一个评审（reviewId 不能为空）');
      }
      const reviewRow = db
        .prepare(`SELECT task_id FROM review WHERE id = ?`)
        .get(input.reviewId) as { task_id: string | null } | undefined;
      db.prepare(
        `INSERT INTO review_item
          (id, review_id, task_id, project_id, status, created_by)
         VALUES (?, ?, ?, ?, 'PENDING', ?)`,
      ).run(input.id, input.reviewId, reviewRow?.task_id ?? null, input.projectId, input.createdBy);
    },

    async listActivitiesByReview(reviewId) {
      const rows = db
        .prepare(
          `${SELECT_REVIEW_ITEM}
           JOIN project p ON p.id = ri.project_id
           WHERE ri.review_id = ?
           ORDER BY p.project_code ASC`,
        )
        .all(reviewId) as Row[];
      return rows.map(mapActivityRow);
    },

    async listActivitiesByReviews(reviewIds) {
      return selectByIds(
        db,
        reviewIds,
        (ph) =>
          `${SELECT_REVIEW_ITEM}
           JOIN project p ON p.id = ri.project_id
           WHERE ri.review_id IN (${ph})
           ORDER BY ri.review_id ASC, p.project_code ASC`,
      ).map(mapActivityRow);
    },

    async deleteUnstartedActivity(activityId) {
      db.prepare(
        `DELETE FROM review_execution_expert
         WHERE execution_id IN (SELECT id FROM review_execution WHERE review_item_id = ?)`,
      ).run(activityId);
      db.prepare(`DELETE FROM review_execution WHERE review_item_id = ?`).run(activityId);
      db.prepare(`DELETE FROM review_item WHERE id = ?`).run(activityId);
    },

    async updateActivityProjection(activityId, status, currentExecutionId) {
      db.prepare(
        `UPDATE review_item SET status = ?, current_execution_id = ?, updated_at = datetime('now') WHERE id = ?`,
      ).run(status, currentExecutionId, activityId);
    },
  };

  return { activities };
}
