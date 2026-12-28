import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { UpdateBuilder } from '../update-builder.ts';
import type {
  ProjectMemberDetail,
  SkeletonProjectListItem,
  SkeletonProjectRepository,
} from '../../../../domain/src/ports/projects.ts';
import crypto from 'node:crypto';
import { mapProjectRow } from './row-mappers.ts';
import { selectByIds } from './select-by-ids.ts';

/** 项目与项目成员的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createProjectRepositories(db: DbClient): { projects: SkeletonProjectRepository } {
  const projects: SkeletonProjectRepository = {
    async listProjects(filter) {
      const where: string[] = [];
      const args: any[] = [];
      if (filter?.projectSetId) {
        where.push('p.project_set_id = ?');
        args.push(filter.projectSetId);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT p.*, u.display_name AS owner_name, sd.name AS current_stage_name, pb.name AS project_set_name,
             (SELECT COUNT(*) FROM activity a WHERE a.project_id = p.id) AS activity_count,
             (SELECT COUNT(*) FROM activity a WHERE a.project_id = p.id AND a.status = 'PASSED') AS passed_count
           FROM project p
           LEFT JOIN sys_user u ON u.id = p.owner_id
           LEFT JOIN stage_definition sd ON sd.stage_code = p.current_stage_code
           LEFT JOIN project_set pb ON pb.id = p.project_set_id
           ${whereSql}
           ORDER BY p.updated_at DESC, p.created_at DESC`,
        )
        .all(...args) as Array<Record<string, any>>;

      return rows.map((r): SkeletonProjectListItem => ({
        project: mapProjectRow(r),
        ownerName: r.owner_name ?? null,
        currentStageName: r.current_stage_name ?? null,
        projectSetName: r.project_set_name ?? null,
        activityCount: Number(r.activity_count ?? 0),
        passedCount: Number(r.passed_count ?? 0),
      }));
    },

    async listPassedReviewStages(projectIds) {
      const ids = projectIds ?? [];
      if (projectIds && ids.length === 0) return [];
      const inSql = projectIds ? `AND project_id IN (${ids.map(() => '?').join(', ')})` : '';
      const rows = db
        .prepare(
          `SELECT DISTINCT project_id, stage_code FROM activity
           WHERE activity_type = 'REVIEW' AND status = 'PASSED' ${inSql}`,
        )
        .all(...ids) as Array<{ project_id: string; stage_code: string }>;
      return rows.map((r) => ({ projectId: r.project_id, stageCode: r.stage_code }));
    },

    async listMemberProjectIds(userId) {
      const rows = db
        .prepare(`SELECT project_id FROM project_member WHERE user_id = ?`)
        .all(userId) as Array<{
        project_id: string;
      }>;
      return rows.map((r) => r.project_id);
    },

    async listExpertAssignedProjectIds(userId) {
      const rows = db
        .prepare(
          `SELECT DISTINCT a.project_id
           FROM review_execution_expert ee
           JOIN review_execution e ON e.id = ee.execution_id
           JOIN activity a ON a.id = e.activity_id
           WHERE ee.user_id = ? AND ee.status = 'ASSIGNED' AND e.is_revoked = 0`,
        )
        .all(userId) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },

    async findProjectById(projectId) {
      const row = db.prepare(`SELECT * FROM project WHERE id = ?`).get(projectId) as
        | Record<string, any>
        | undefined;
      return row ? mapProjectRow(row) : undefined;
    },

    async findProjectsByIds(projectIds) {
      return selectByIds(db, projectIds, (ph) => `SELECT * FROM project WHERE id IN (${ph})`).map(
        mapProjectRow,
      );
    },

    async findProjectByCode(projectCode) {
      const row = db.prepare(`SELECT * FROM project WHERE project_code = ?`).get(projectCode) as
        | Record<string, any>
        | undefined;
      return row ? mapProjectRow(row) : undefined;
    },

    async listProjectMembersWithUsers(projectId) {
      const rows = db
        .prepare(
          `SELECT pm.user_id, pm.project_role, u.username, u.display_name, u.dept_code, u.industry_code
           FROM project_member pm
           JOIN sys_user u ON u.id = pm.user_id
           WHERE pm.project_id = ?
           ORDER BY CASE WHEN pm.project_role = 'OWNER' THEN 0 ELSE 1 END, u.display_name ASC`,
        )
        .all(projectId) as Array<Record<string, any>>;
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
      const row = db
        .prepare(`SELECT project_role FROM project_member WHERE project_id = ? AND user_id = ?`)
        .get(projectId, userId) as { project_role: string } | undefined;
      return row?.project_role;
    },

    async getProjectMemberIds(projectId) {
      const rows = db
        .prepare(`SELECT user_id FROM project_member WHERE project_id = ?`)
        .all(projectId) as Array<{
        user_id: string;
      }>;
      return rows.map((r) => r.user_id);
    },

    async listProjectMemberIdsByProjectIds(projectIds) {
      return selectByIds(
        db,
        projectIds,
        (ph) => `SELECT project_id, user_id FROM project_member WHERE project_id IN (${ph})`,
      ).map((r) => ({ projectId: r.project_id as string, userId: r.user_id as string }));
    },

    async isExpertAssignedOnProject(projectId, userId) {
      const row = db
        .prepare(
          `SELECT 1 AS ok
           FROM review_execution_expert ee
           JOIN review_execution e ON e.id = ee.execution_id
           JOIN activity a ON a.id = e.activity_id
           WHERE a.project_id = ? AND ee.user_id = ? AND ee.status = 'ASSIGNED' AND e.is_revoked = 0
           LIMIT 1`,
        )
        .get(projectId, userId);
      return Boolean(row);
    },

    async listActiveBizAdminIds() {
      const rows = db
        .prepare(
          `SELECT id FROM sys_user WHERE account_kind = 'PERSON' AND is_biz_admin = 1 AND status = 'ACTIVE'`,
        )
        .all() as Array<{ id: string }>;
      return rows.map((r) => r.id);
    },

    async createProject(input) {
      db.prepare(
        `INSERT INTO project (id, project_code, name, description, dept_code, industry_code, owner_id, current_stage_code, visibility_scope, project_set_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.id,
        input.projectCode,
        input.name,
        input.description ?? null,
        input.deptCode,
        input.industryCode,
        input.ownerId,
        input.currentStageCode ?? null,
        input.visibilityScope,
        input.projectSetId ?? null,
      );

      const insMem = db.prepare(
        `INSERT OR IGNORE INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, ?)`,
      );
      insMem.run(crypto.randomUUID(), input.id, input.ownerId, 'OWNER');
      for (const uid of input.memberIds) {
        if (uid && uid !== input.ownerId) {
          insMem.run(crypto.randomUUID(), input.id, uid, 'MEMBER');
        }
      }
    },

    async updateProject(projectId, patch) {
      const update = new UpdateBuilder('sqlite', 'project')
        .set('name', patch.name)
        .set('description', patch.description)
        .set('current_stage_code', patch.currentStageCode)
        .set('visibility_scope', patch.visibilityScope)
        .set('project_set_id', patch.projectSetId);
      if (!update.hasChanges) return;
      const statement = update.buildById(projectId);
      db.prepare(statement.sql).run(...(statement.args as any[]));
    },

    async replaceProjectMembers(projectId, members, primaryOwnerId) {
      db.prepare(`DELETE FROM project_member WHERE project_id = ?`).run(projectId);
      const ins = db.prepare(
        `INSERT INTO project_member (id, project_id, user_id, project_role) VALUES (?, ?, ?, ?)`,
      );
      for (const m of members) {
        ins.run(crypto.randomUUID(), projectId, m.userId, m.role);
      }
      db.prepare(`UPDATE project SET owner_id = ?, updated_at = datetime('now') WHERE id = ?`).run(
        primaryOwnerId,
        projectId,
      );
    },
  };

  return { projects };
}
