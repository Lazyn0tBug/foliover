import type { Sql } from 'postgres';
import { UpdateBuilder } from '../update-builder.ts';
import type { ReviewRepository } from '../../../../domain/src/ports/reviews.ts';
import type { ReviewAssignmentRepository } from '../../../../domain/src/ports/review-assignments.ts';
import { mapReviewRow, mapTaskRow } from './row-mappers.ts';

/** 评审与任务（任务关联项目的读取两者共用）的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createReviewRepositories(q: Sql): {
  reviews: ReviewRepository;
  reviewAssignments: ReviewAssignmentRepository;
} {
  const reviews: ReviewRepository = {
    async listReviews(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.stageCode) {
        args.push(filter.stageCode);
        conditions.push(`r.stage_code = $${args.length}`);
      }
      if (filter.kindCode) {
        args.push(filter.kindCode);
        conditions.push(`r.kind_code = $${args.length}`);
      }
      if (filter.status) {
        args.push(filter.status);
        conditions.push(`r.status = $${args.length}`);
      }
      if (filter.projectSetId) {
        args.push(filter.projectSetId);
        conditions.push(
          `EXISTS (SELECT 1 FROM task t2 WHERE t2.id = r.task_id AND t2.project_set_id = $${args.length})`,
        );
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await q.unsafe<Record<string, any>[]>(
        `SELECT r.*, k.name AS kind_name, s.name AS stage_name,
                COUNT(a.id)::int AS item_count,
                COUNT(a.id) FILTER (WHERE a.status = 'PASSED')::int AS passed_count,
                COUNT(a.id) FILTER (WHERE a.status = 'FAILED_FINAL')::int AS failed_count,
                COUNT(a.id) FILTER (WHERE a.status IN ('IN_PROGRESS', 'FAILED_RETRYABLE'))::int AS in_progress_count
         FROM review r
         LEFT JOIN task_template k ON k.code = r.kind_code
         LEFT JOIN stage_definition s ON s.stage_code = r.stage_code
         LEFT JOIN review_item a ON a.review_id = r.id
         ${where}
         GROUP BY r.id, k.name, s.name
         ORDER BY r.created_at DESC, r.review_code DESC`,
        args,
      );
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
      // 计数表一行一年：INSERT ... ON CONFLICT DO UPDATE 在行锁内加一，并发新建拿到不同序号；
      // 该年第一次分配时从已有编码的最大序号接着编。
      // 注意：substring(x FROM 参数) 在参数推断为文本时是正则截取，这里用 split_part 取第三段。
      const pattern = `^RV-${year}-[0-9]+$`;
      const rows = await q<{ last_seq: number }[]>`
        INSERT INTO review_code_seq (year, last_seq)
        VALUES (
          ${year},
          (SELECT COALESCE(MAX(split_part(review_code, '-', 3)::int), 0) + 1
             FROM review
            WHERE review_code ~ ${pattern})
        )
        ON CONFLICT (year) DO UPDATE SET last_seq = review_code_seq.last_seq + 1
        RETURNING last_seq
      `;
      return Number(rows[0]!.last_seq);
    },

    async findReviewById(reviewId) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM review WHERE id = ${reviewId}`;
      return rows[0] ? mapReviewRow(rows[0]) : undefined;
    },

    async findReviewsByIds(reviewIds) {
      if (reviewIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM review WHERE id = ANY(${[...new Set(reviewIds)]}::uuid[])
      `;
      return rows.map(mapReviewRow);
    },

    async findReviewByIdForUpdate(reviewId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM review WHERE id = ${reviewId} FOR UPDATE`;
      return rows[0] ? mapReviewRow(rows[0]) : undefined;
    },

    async findReviewByTaskId(taskId) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM review WHERE task_id = ${taskId}`;
      return rows[0] ? mapReviewRow(rows[0]) : undefined;
    },

    async listReviewsByProjectSet(projectSetId) {
      const rows = await q<Record<string, any>[]>`
        SELECT r.* FROM review r JOIN task t ON t.id = r.task_id
        WHERE t.project_set_id = ${projectSetId} ORDER BY r.created_at, r.review_code
      `;
      return rows.map(mapReviewRow);
    },

    async createReview(input) {
      await q`
        INSERT INTO review (id, review_code, title, kind_code, stage_code, task_id, derived_from_review_id, review_model_id, materials_json, status, created_by)
        VALUES (${input.id}, ${input.reviewCode}, ${input.title}, ${input.kindCode}, ${input.stageCode}, ${input.taskId ?? null}, ${input.derivedFromReviewId ?? null}, ${input.reviewModelId ?? null}, ${q.json((input.materials ?? []) as any)}, 'PLANNING', ${input.createdBy})
      `;
    },

    async updateReview(reviewId, patch) {
      const update = new UpdateBuilder('postgres', 'review')
        .set('title', patch.title)
        .set('task_id', patch.taskId)
        .set('derived_from_review_id', patch.derivedFromReviewId)
        .setJson('materials_json', patch.materials);
      update
        .set('status', patch.status)
        .setJson('dispatch_params_json', patch.dispatchParams)
        .set('review_model_id', patch.reviewModelId)
        .setJson('review_rule_json', patch.reviewRule)
        .set('expert_group_id', patch.expertGroupId);
      if (!update.hasChanges) return;
      const statement = update.buildById(reviewId);
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async deleteReview(reviewId) {
      await q`DELETE FROM review WHERE id = ${reviewId}`;
    },
  };

  const loadTaskProjectIds = async (taskIds: string[]): Promise<Map<string, string[]>> => {
    const map = new Map<string, string[]>(taskIds.map((id) => [id, []]));
    if (taskIds.length === 0) return map;
    const rows = await q<{ task_id: string; project_id: string }[]>`
      SELECT task_id, project_id FROM review_assignment_project
      WHERE task_id = ANY(${taskIds}::uuid[])
      ORDER BY sort_order, project_id
    `;
    for (const r of rows) map.get(r.task_id)?.push(r.project_id);
    return map;
  };

  const tasks: ReviewAssignmentRepository = {
    async listTasks(filter) {
      const conditions: string[] = [];
      const args: any[] = [];
      if (filter.taskType) {
        args.push(filter.taskType);
        conditions.push(`t.task_type = $${args.length}`);
      }
      if (filter.sourceType) {
        args.push(filter.sourceType);
        conditions.push(`t.source_type = $${args.length}`);
      }
      if (filter.sourceId) {
        args.push(filter.sourceId);
        conditions.push(`t.source_id = $${args.length}`);
      }
      if (filter.assigneeId) {
        args.push(filter.assigneeId);
        conditions.push(`t.assignee_id = $${args.length}`);
      }
      if (filter.projectId) {
        args.push(filter.projectId);
        conditions.push(
          `EXISTS (SELECT 1 FROM review_assignment_project tp WHERE tp.task_id = t.id AND tp.project_id = $${args.length})`,
        );
      }
      if (filter.statuses && filter.statuses.length > 0) {
        args.push(filter.statuses);
        conditions.push(`t.status = ANY($${args.length}::text[])`);
      }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await q.unsafe<Record<string, any>[]>(
        `SELECT t.* FROM review_assignment t ${where} ORDER BY t.created_at DESC, t.id`,
        args,
      );
      const projectIds = await loadTaskProjectIds(rows.map((r) => r.id));
      return rows.map((r) => mapTaskRow(r, projectIds.get(r.id) ?? []));
    },

    async findTaskById(taskId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM review_assignment WHERE id = ${taskId}`;
      if (!rows[0]) return undefined;
      const projectIds = await loadTaskProjectIds([rows[0].id]);
      return mapTaskRow(rows[0], projectIds.get(rows[0].id) ?? []);
    },

    async createTask(input) {
      await q`
        INSERT INTO review_assignment (id, task_type, title, assignee_id, assignee_role, source_type, source_id, status, created_by)
        VALUES (${input.id}, ${input.taskType}, ${input.title}, ${input.assigneeId}, ${input.assigneeRole}, ${input.sourceType}, ${input.sourceId}, 'OPEN', ${input.createdBy})
      `;
      await tasks.setTaskProjects(input.id, input.projectIds);
    },

    async updateTask(taskId, patch) {
      const update = new UpdateBuilder('postgres', 'review_assignment')
        .set('title', patch.title)
        .set('status', patch.status);
      if (!update.hasChanges) return;
      const statement = update.buildById(taskId);
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async setTaskProjects(taskId, projectIds) {
      await q`DELETE FROM review_assignment_project WHERE task_id = ${taskId}`;
      for (const [i, projectId] of projectIds.entries()) {
        await q`
          INSERT INTO review_assignment_project (task_id, project_id, sort_order)
          VALUES (${taskId}, ${projectId}, ${i + 1})
        `;
      }
      await q`UPDATE review_assignment SET updated_at = NOW() WHERE id = ${taskId}`;
    },

    async deleteTasksBySource(sourceType, sourceId) {
      await q`
        DELETE FROM review_assignment_project
         WHERE task_id IN (SELECT id FROM review_assignment WHERE source_type = ${sourceType} AND source_id = ${sourceId})
      `;
      const rows = await q<{ id: string }[]>`
        DELETE FROM review_assignment WHERE source_type = ${sourceType} AND source_id = ${sourceId} RETURNING id
      `;
      return rows.length;
    },
  };

  return { reviews, reviewAssignments: tasks };
}
