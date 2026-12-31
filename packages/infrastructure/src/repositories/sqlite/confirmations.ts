import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { ConfirmationRepository } from '../../../../domain/src/ports/confirmations.ts';
import { createConfirmationRowMappers } from '../confirmation-row-mappers.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapConfirmationRow } = createConfirmationRowMappers(sqliteRowCodec);

type Row = Record<string, any>;

const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** 确认登记的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createConfirmationRepository(db: DbClient): ConfirmationRepository {
  return {
    async insertConfirmation(c) {
      db.prepare(
        `INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis,
           material_refs_json, note, supersedes_id, registered_by, registered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        c.id,
        c.kind,
        c.targetType,
        c.targetId,
        c.projectId,
        c.result,
        c.basis,
        JSON.stringify(c.materials),
        c.note,
        c.supersedesId,
        c.registeredBy,
        c.registeredAt,
      );
    },

    async listByTargets(targetType, targetIds) {
      if (targetIds.length === 0) return [];
      const rows = db
        .prepare(
          `SELECT * FROM confirmation WHERE target_type = ? AND target_id IN (${marks(targetIds.length)})
           ORDER BY registered_at ASC, id ASC`,
        )
        .all(targetType, ...targetIds) as Row[];
      return rows.map(mapConfirmationRow);
    },

    async listByProject(projectId) {
      const rows = db
        .prepare(
          `SELECT * FROM confirmation WHERE project_id = ? ORDER BY registered_at ASC, id ASC`,
        )
        .all(projectId) as Row[];
      return rows.map(mapConfirmationRow);
    },

    async listTerminatedProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const inSql = projectIds ? `AND c.project_id IN (${marks(projectIds.length)})` : '';
      const rows = db
        .prepare(
          `SELECT DISTINCT c.project_id FROM confirmation c
           WHERE c.kind = 'RESEARCH_TERMINATION' AND c.result = 'TERMINATED'
             AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id) ${inSql}`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },

    async listProjectInitiationStates(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const inSql = projectIds ? `AND c.project_id IN (${marks(projectIds.length)})` : '';
      const rows = db
        .prepare(
          `SELECT c.project_id, c.kind, c.result FROM confirmation c
           WHERE c.kind IN ('INITIATION_CONFIRMATION', 'INITIATION_TERMINATION')
             AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id) ${inSql}
           ORDER BY c.registered_at ASC, c.id ASC`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string; kind: string; result: string }>;
      const byProject = new Map<
        string,
        { initiation: 'INITIATED' | 'NOT_INITIATED' | null; initiationTerminated: boolean }
      >();
      for (const r of rows) {
        const cur = byProject.get(r.project_id) ?? {
          initiation: null,
          initiationTerminated: false,
        };
        if (r.kind === 'INITIATION_CONFIRMATION') {
          cur.initiation = r.result === 'INITIATED' ? 'INITIATED' : 'NOT_INITIATED';
        } else if (r.kind === 'INITIATION_TERMINATION') {
          cur.initiationTerminated = true;
        }
        byProject.set(r.project_id, cur);
      }
      return [...byProject.entries()].map(([projectId, s]) => ({ projectId, ...s }));
    },

    async listInitialTestConfirmedProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const inSql = projectIds ? `AND c.project_id IN (${marks(projectIds.length)})` : '';
      const rows = db
        .prepare(
          `SELECT DISTINCT c.project_id FROM confirmation c
           WHERE c.kind = 'INITIAL_TEST_CONFIRMATION' AND c.result = 'PASSED' AND c.project_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id) ${inSql}`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },

    async listDeliveredProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const inSql = projectIds ? `AND c.project_id IN (${marks(projectIds.length)})` : '';
      const rows = db
        .prepare(
          `SELECT DISTINCT c.project_id FROM confirmation c
           WHERE c.kind = 'OUTCOME_COLLECTION_CONFIRMATION' AND c.result = 'CONFIRMED'
             AND c.project_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id) ${inSql}`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },
  };
}
