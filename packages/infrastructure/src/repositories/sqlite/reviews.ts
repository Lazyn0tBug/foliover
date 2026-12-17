import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { UpdateBuilder } from '../update-builder.ts';
import type { ReviewRepository } from '../../../../domain/src/ports/reviews.ts';
import type { TaskRepository } from '../../../../domain/src/ports/tasks.ts';
import { mapReviewRow, mapTaskRow } from './row-mappers.ts';

/** 评审与任务（任务关联项目的读取两者共用）的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createReviewRepositories(db: DbClient): {
  reviews: ReviewRepository;
  tasks: TaskRepository;
} {
  const reviews: ReviewRepository = {
    async listReviews(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.stageCode) {
        conditions.push('r.stage_code = ?');
        args.push(filter.stageCode);
      }
      if (filter.kindCode) {
        conditions.push('r.kind_code = ?');
        args.push(filter.kindCode);
      }
      if (filter.status) {
        conditions.push('r.status = ?');
        args.push(filter.status);
      }
      if (filter.batchId) {
        conditions.push(
          `EXISTS (SELECT 1 FROM activity a2 JOIN project p2 ON p2.id = a2.project_id
                   WHERE a2.review_id = r.id AND p2.batch_id = ?)`,
        );
        args.push(filter.batchId);
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT r.*, k.name AS kind_name, s.name AS stage_name,
                  COUNT(a.id) AS item_count,
                  SUM(CASE WHEN a.status = 'PASSED' THEN 1 ELSE 0 END) AS passed_count,
                  SUM(CASE WHEN a.status = 'FAILED_FINAL' THEN 1 ELSE 0 END) AS failed_count,
                  SUM(CASE WHEN a.status IN ('IN_PROGRESS', 'FAILED_RETRYABLE') THEN 1 ELSE 0 END) AS in_progress_count
           FROM review r
           LEFT JOIN review_kind k ON k.kind_code = r.kind_code
           LEFT JOIN stage_definition s ON s.stage_code = r.stage_code
           LEFT JOIN activity a ON a.review_id = r.id
           ${where}
           GROUP BY r.id
           ORDER BY r.created_at DESC, r.review_code DESC`,
        )
        .all(...args) as Array<Record<string, any>>;
      return rows.map((r) => ({
        ...mapReviewRow(r),
        kindName: r.kind_name ?? null,
        stageName: r.stage_name ?? null,
        itemCount: Number(r.item_count ?? 0),
        passedCount: Number(r.passed_count ?? 0),
        failedCount: Number(r.failed_count ?? 0),
        inProgressCount: Number(r.in_progress_count ?? 0),
      }));
    },

    async allocateReviewCodeSeq(year) {
      // 计数表一行一年：第一次分配时从该年已有编码的最大序号接着编；之后行内加一。
      // SQLite 写事务本身串行（BEGIN IMMEDIATE），不会两次拿到同一个序号。
      const prefix = `RV-${year}-`;
      const row = db
        .prepare(
          `INSERT INTO review_code_seq (year, last_seq)
           VALUES (?, (SELECT COALESCE(MAX(CAST(substr(review_code, ?) AS INTEGER)), 0) + 1
                         FROM review
                        WHERE review_code LIKE ? AND substr(review_code, ?) GLOB '[0-9]*'))
           ON CONFLICT (year) DO UPDATE SET last_seq = last_seq + 1
           RETURNING last_seq`,
        )
        .get(year, prefix.length + 1, `${prefix}%`, prefix.length + 1) as { last_seq: number };
      return Number(row.last_seq);
    },

    async findReviewById(reviewId) {
      const row = db.prepare(`SELECT * FROM review WHERE id = ?`).get(reviewId) as
        | Record<string, any>
        | undefined;
      return row ? mapReviewRow(row) : undefined;
    },

    async findReviewByIdForUpdate(reviewId) {
      return reviews.findReviewById(reviewId);
    },

    async createReview(input) {
      db.prepare(
        `INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, derived_from_review_id, materials_json, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PLANNING', ?)`,
      ).run(
        input.id,
        input.reviewCode,
        input.title,
        input.kindCode,
        input.stageCode,
        input.rubricId ?? null,
        input.derivedFromReviewId ?? null,
        JSON.stringify(input.materials ?? []),
        input.createdBy,
      );
    },

    async updateReview(reviewId, patch) {
      const update = new UpdateBuilder('sqlite', 'review')
        .set('title', patch.title)
        .setJson('materials_json', patch.materials)
        .set('rubric_id', patch.rubricId)
        .setBoolean('rubric_owned', patch.rubricOwned);
      if (patch.rubricConfirmation) {
        update
          .set('rubric_confirmed_by', patch.rubricConfirmation.confirmedBy)
          .setNow('rubric_confirmed_at');
      } else if (patch.rubricConfirmation === null) {
        update.setNull('rubric_confirmed_by').setNull('rubric_confirmed_at');
      }
      if (patch.rubricLock) {
        update
          .set('rubric_lock_user_id', patch.rubricLock.userId)
          .setTimestamp('rubric_lock_expires_at', patch.rubricLock.expiresAt);
      } else if (patch.rubricLock === null) {
        update.setNull('rubric_lock_user_id').setNull('rubric_lock_expires_at');
      }
      update.set('status', patch.status).setJson('dispatch_params_json', patch.dispatchParams);
      if (!update.hasChanges) return;
      const statement = update.buildById(reviewId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async deleteReview(reviewId) {
      db.prepare(`DELETE FROM review WHERE id = ?`).run(reviewId);
    },
  };

  function loadTaskProjectIds(taskIds: string[]): Map<string, string[]> {
    const map = new Map<string, string[]>(taskIds.map((id) => [id, []]));
    if (taskIds.length === 0) return map;
    const rows = db
      .prepare(
        `SELECT task_id, project_id FROM task_project
         WHERE task_id IN (${taskIds.map(() => '?').join(', ')})
         ORDER BY sort_order, project_id`,
      )
      .all(...taskIds) as Array<{ task_id: string; project_id: string }>;
    for (const r of rows) map.get(r.task_id)?.push(r.project_id);
    return map;
  }

  const tasks: TaskRepository = {
    async listTasks(filter) {
      const where: string[] = [];
      const args: any[] = [];
      if (filter.taskType) {
        where.push('t.task_type = ?');
        args.push(filter.taskType);
      }
      if (filter.sourceType) {
        where.push('t.source_type = ?');
        args.push(filter.sourceType);
      }
      if (filter.sourceId) {
        where.push('t.source_id = ?');
        args.push(filter.sourceId);
      }
      if (filter.assigneeId) {
        where.push('t.assignee_id = ?');
        args.push(filter.assigneeId);
      }
      if (filter.projectId) {
        where.push(
          'EXISTS (SELECT 1 FROM task_project tp WHERE tp.task_id = t.id AND tp.project_id = ?)',
        );
        args.push(filter.projectId);
      }
      if (filter.statuses && filter.statuses.length > 0) {
        where.push(`t.status IN (${filter.statuses.map(() => '?').join(', ')})`);
        args.push(...filter.statuses);
      }
      const rows = db
        .prepare(
          `SELECT t.* FROM task t
           ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
           ORDER BY t.created_at DESC, t.id`,
        )
        .all(...args) as Array<Record<string, any>>;
      const projectIds = loadTaskProjectIds(rows.map((r) => r.id));
      return rows.map((r) => mapTaskRow(r, projectIds.get(r.id) ?? []));
    },

    async findTaskById(taskId) {
      const row = db.prepare(`SELECT * FROM task WHERE id = ?`).get(taskId) as
        | Record<string, any>
        | undefined;
      if (!row) return undefined;
      return mapTaskRow(row, loadTaskProjectIds([row.id]).get(row.id) ?? []);
    },

    async createTask(input) {
      db.prepare(
        `INSERT INTO task (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)`,
      ).run(
        input.id,
        input.taskType,
        input.title,
        input.assigneeId,
        input.assigneeRole,
        input.sourceType,
        input.sourceId,
        input.createdBy,
      );
      await tasks.setTaskProjects(input.id, input.projectIds);
    },

    async updateTask(taskId, patch) {
      const update = new UpdateBuilder('sqlite', 'task')
        .set('title', patch.title)
        .set('status', patch.status);
      if (!update.hasChanges) return;
      const statement = update.buildById(taskId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async setTaskProjects(taskId, projectIds) {
      db.prepare(`DELETE FROM task_project WHERE task_id = ?`).run(taskId);
      const ins = db.prepare(
        `INSERT INTO task_project (task_id, project_id, sort_order) VALUES (?, ?, ?)`,
      );
      projectIds.forEach((projectId, i) => ins.run(taskId, projectId, i + 1));
      db.prepare(`UPDATE task SET updated_at = datetime('now') WHERE id = ?`).run(taskId);
    },

    async deleteTasksBySource(sourceType, sourceId) {
      db.prepare(
        `DELETE FROM task_project
          WHERE task_id IN (SELECT id FROM task WHERE source_type = ? AND source_id = ?)`,
      ).run(sourceType, sourceId);
      const res = db
        .prepare(`DELETE FROM task WHERE source_type = ? AND source_id = ?`)
        .run(sourceType, sourceId);
      return Number(res.changes ?? 0);
    },
  };

  return { reviews, tasks };
}
