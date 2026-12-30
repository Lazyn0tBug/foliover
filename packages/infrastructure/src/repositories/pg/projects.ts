import type { Sql } from 'postgres';
import { UpdateBuilder } from '../update-builder.ts';
import type {
  ProjectMemberDetail,
  SkeletonProjectListItem,
  SkeletonProjectRepository,
} from '../../../../domain/src/ports/projects.ts';
import crypto from 'node:crypto';
import { mapProjectRow } from './row-mappers.ts';
import type { ActivityStatus } from '../../../../domain/src/research/types.ts';
import type { StageCode } from '../../../../domain/src/research/stages.ts';

/** 项目与项目成员的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createProjectRepositories(q: Sql): { projects: SkeletonProjectRepository } {
  const projects: SkeletonProjectRepository = {
    async listProjects(filter) {
      const projectSetId = filter?.projectSetId ?? null;
      const rows = await q<Record<string, any>[]>`
        SELECT p.*, u.display_name AS owner_name, pb.name AS project_set_name,
          (SELECT COUNT(*)::int FROM activity a WHERE a.project_id = p.id) AS activity_count,
          (SELECT COUNT(*)::int FROM activity a WHERE a.project_id = p.id AND a.status = 'PASSED') AS passed_count
        FROM project p
        LEFT JOIN sys_user u ON u.id = p.owner_id
        LEFT JOIN project_set pb ON pb.id = p.project_set_id
        WHERE (${projectSetId}::uuid IS NULL OR p.project_set_id = ${projectSetId})
        ORDER BY p.updated_at DESC, p.created_at DESC
      `;
      return rows.map((r): SkeletonProjectListItem => ({
        project: mapProjectRow(r),
        ownerName: r.owner_name ?? null,
        projectSetName: r.project_set_name ?? null,
        activityCount: Number(r.activity_count ?? 0),
        passedCount: Number(r.passed_count ?? 0),
      }));
    },

    async listReviewItemResults(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      // 只查需要的项目，避免详情页读出全部评审项再筛。
      // 评审性质：已开评取记下的评审规则，否则取所选评审模型
      type Row = { project_id: string; stage_code: string; status: string; nature: string | null };
      const rows = await q<Row[]>`
        SELECT DISTINCT a.project_id, a.stage_code, a.status,
               COALESCE(r.review_rule_json ->> 'nature', m.nature) AS nature
        FROM activity a
        LEFT JOIN review r ON r.id = a.review_id
        LEFT JOIN review_model m ON m.id = r.review_model_id
        WHERE a.activity_type = 'REVIEW' AND a.status = 'PASSED'
          AND EXISTS (SELECT 1 FROM confirmation c
                      WHERE c.target_type = 'REVIEW_ROUND' AND c.target_id = a.current_execution_id)
          AND (${projectIds ?? null}::uuid[] IS NULL OR a.project_id = ANY(${projectIds ?? null}::uuid[]))
      `;
      return rows.map((r) => ({
        projectId: r.project_id,
        stageCode: r.stage_code as StageCode,
        status: r.status as ActivityStatus,
        advisory: r.nature === 'ADVISORY',
      }));
    },

    async listMemberProjectIds(userId) {
      const rows = await q<
        { project_id: string }[]
      >`SELECT project_id FROM project_member WHERE user_id = ${userId}`;
      return rows.map((r) => r.project_id);
    },

    async listExpertAssignedProjectIds(userId) {
      const rows = await q<{ project_id: string }[]>`
        SELECT DISTINCT a.project_id
        FROM review_execution_expert ee
        JOIN review_execution e ON e.id = ee.execution_id
        JOIN activity a ON a.id = e.activity_id
        WHERE ee.user_id = ${userId} AND ee.status = 'ASSIGNED' AND e.is_revoked = false
      `;
      return rows.map((r) => r.project_id);
    },

    async findProjectById(projectId) {
      const rows = await q<Record<string, any>[]>`SELECT * FROM project WHERE id = ${projectId}`;
      return rows[0] ? mapProjectRow(rows[0]) : undefined;
    },

    async findProjectByIdForUpdate(projectId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM project WHERE id = ${projectId} FOR UPDATE`;
      return rows[0] ? mapProjectRow(rows[0]) : undefined;
    },

    async findProjectsByIds(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await q<Record<string, any>[]>`
        SELECT * FROM project WHERE id = ANY(${[...new Set(projectIds)]}::uuid[])
      `;
      return rows.map(mapProjectRow);
    },

    async findProjectByCode(projectCode) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM project WHERE project_code = ${projectCode}`;
      return rows[0] ? mapProjectRow(rows[0]) : undefined;
    },

    async listProjectMembersWithUsers(projectId) {
      const rows = await q<Record<string, any>[]>`
        SELECT pm.user_id, pm.project_role, u.username, u.display_name, u.dept_code, u.industry_code
        FROM project_member pm
        JOIN sys_user u ON u.id = pm.user_id
        WHERE pm.project_id = ${projectId}
        ORDER BY CASE WHEN pm.project_role = 'OWNER' THEN 0 ELSE 1 END, u.display_name ASC
      `;
      return rows.map((r): ProjectMemberDetail => ({
        userId: r.user_id,
        role: r.project_role as 'OWNER' | 'MEMBER',
        username: r.username,
        displayName: r.display_name,
        deptCode: r.dept_code,
        industryCode: r.industry_code,
      }));
    },

    async getProjectMemberRole(projectId, userId) {
      const rows = await q<{ project_role: string }[]>`
        SELECT project_role FROM project_member WHERE project_id = ${projectId} AND user_id = ${userId}
      `;
      return rows[0]?.project_role;
    },

    async getProjectMemberIds(projectId) {
      const rows = await q<
        { user_id: string }[]
      >`SELECT user_id FROM project_member WHERE project_id = ${projectId}`;
      return rows.map((r) => r.user_id);
    },

    async listProjectMemberIdsByProjectIds(projectIds) {
      if (projectIds.length === 0) return [];
      const rows = await q<{ project_id: string; user_id: string }[]>`
        SELECT project_id, user_id FROM project_member
        WHERE project_id = ANY(${[...new Set(projectIds)]}::uuid[])
      `;
      return rows.map((r) => ({ projectId: r.project_id, userId: r.user_id }));
    },

    async isExpertAssignedOnProject(projectId, userId) {
      const rows = await q<{ ok: number }[]>`
        SELECT 1 AS ok
        FROM review_execution_expert ee
        JOIN review_execution e ON e.id = ee.execution_id
        JOIN activity a ON a.id = e.activity_id
        WHERE a.project_id = ${projectId} AND ee.user_id = ${userId} AND ee.status = 'ASSIGNED' AND e.is_revoked = false
        LIMIT 1
      `;
      return rows.length > 0;
    },

    async listActiveBizAdminIds() {
      const rows = await q<{ id: string }[]>`
        SELECT id FROM sys_user WHERE account_kind = 'PERSON' AND is_biz_admin AND status = 'ACTIVE'
      `;
      return rows.map((r) => r.id);
    },

    async createProject(input) {
      await q`
        INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, visibility_scope, project_set_id)
        VALUES (${input.id}, ${input.projectCode}, ${input.name}, ${input.description ?? null}, ${input.deptCode}, ${input.industryCode}, ${input.ownerId}, ${input.visibilityScope}, ${input.projectSetId})
      `;
      await q`
        INSERT INTO project_member (id, project_id, user_id, project_role)
        VALUES (${crypto.randomUUID()}, ${input.id}, ${input.ownerId}, 'OWNER')
        ON CONFLICT (project_id, user_id) DO NOTHING
      `;
      for (const uid of input.memberIds) {
        if (uid && uid !== input.ownerId) {
          await q`
            INSERT INTO project_member (id, project_id, user_id, project_role)
            VALUES (${crypto.randomUUID()}, ${input.id}, ${uid}, 'MEMBER')
            ON CONFLICT (project_id, user_id) DO NOTHING
          `;
        }
      }
    },

    async updateProject(projectId, patch) {
      const update = new UpdateBuilder('postgres', 'project')
        .set('name', patch.name)
        .set('description', patch.description)
        .set('visibility_scope', patch.visibilityScope);
      if (!update.hasChanges) return;
      const statement = update.buildById(projectId);
      await q.unsafe(statement.sql, statement.args as any[]);
    },

    async replaceProjectMembers(projectId, members, primaryOwnerId) {
      await q`DELETE FROM project_member WHERE project_id = ${projectId}`;
      for (const m of members) {
        await q`
          INSERT INTO project_member (id, project_id, user_id, project_role)
          VALUES (${crypto.randomUUID()}, ${projectId}, ${m.userId}, ${m.role})
        `;
      }
      await q`UPDATE project SET owner_id = ${primaryOwnerId}, updated_at = NOW() WHERE id = ${projectId}`;
    },
  };

  return { projects };
}
