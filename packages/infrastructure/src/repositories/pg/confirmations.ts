import type { Sql } from 'postgres';
import type { ConfirmationRepository } from '../../../../domain/src/ports/confirmations.ts';
import { createConfirmationRowMappers } from '../confirmation-row-mappers.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapConfirmationRow } = createConfirmationRowMappers(pgRowCodec);

type Row = Record<string, any>;

/** 确认登记的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createConfirmationRepository(q: Sql): ConfirmationRepository {
  return {
    async insertConfirmation(c) {
      await q`
        INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis,
          material_refs_json, note, supersedes_id, registered_by, registered_at)
        VALUES (${c.id}, ${c.kind}, ${c.targetType}, ${c.targetId}, ${c.projectId}, ${c.result},
          ${c.basis}, ${q.json(c.materials as any)}, ${c.note}, ${c.supersedesId}, ${c.registeredBy},
          ${c.registeredAt})`;
    },

    async listByTargets(targetType, targetIds) {
      if (targetIds.length === 0) return [];
      const rows = await q<Row[]>`
        SELECT * FROM confirmation
        WHERE target_type = ${targetType} AND target_id = ANY(${[...new Set(targetIds)]}::uuid[])
        ORDER BY registered_at ASC, id ASC`;
      return rows.map(mapConfirmationRow);
    },

    async listByProject(projectId) {
      const rows = await q<Row[]>`
        SELECT * FROM confirmation WHERE project_id = ${projectId}
        ORDER BY registered_at ASC, id ASC`;
      return rows.map(mapConfirmationRow);
    },

    async listTerminatedProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const ids = projectIds ? [...new Set(projectIds)] : null;
      const rows = await q<Array<{ project_id: string }>>`
        SELECT DISTINCT c.project_id FROM confirmation c
        WHERE c.kind = 'RESEARCH_TERMINATION' AND c.result = 'TERMINATED'
          AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
          AND (${ids}::uuid[] IS NULL OR c.project_id = ANY(${ids}::uuid[]))`;
      return rows.map((r) => String(r.project_id));
    },

    async listProjectInitiationStates(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const ids = projectIds ? [...new Set(projectIds)] : null;
      const rows = await q<Array<{ project_id: string; kind: string; result: string }>>`
        SELECT c.project_id, c.kind, c.result FROM confirmation c
        WHERE c.kind IN ('INITIATION_CONFIRMATION', 'INITIATION_TERMINATION')
          AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
          AND (${ids}::uuid[] IS NULL OR c.project_id = ANY(${ids}::uuid[]))
        ORDER BY c.registered_at ASC, c.id ASC`;
      const byProject = new Map<
        string,
        { initiation: 'INITIATED' | 'NOT_INITIATED' | null; initiationTerminated: boolean }
      >();
      for (const r of rows) {
        const pid = String(r.project_id);
        const cur = byProject.get(pid) ?? { initiation: null, initiationTerminated: false };
        if (r.kind === 'INITIATION_CONFIRMATION') {
          cur.initiation = r.result === 'INITIATED' ? 'INITIATED' : 'NOT_INITIATED';
        } else if (r.kind === 'INITIATION_TERMINATION') {
          cur.initiationTerminated = true;
        }
        byProject.set(pid, cur);
      }
      return [...byProject.entries()].map(([projectId, s]) => ({ projectId, ...s }));
    },

    async listInitialTestConfirmedProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const ids = projectIds ? [...new Set(projectIds)] : null;
      const rows = await q<Array<{ project_id: string }>>`
        SELECT DISTINCT c.project_id FROM confirmation c
        WHERE c.kind = 'INITIAL_TEST_CONFIRMATION' AND c.result = 'PASSED' AND c.project_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
          AND (${ids}::uuid[] IS NULL OR c.project_id = ANY(${ids}::uuid[]))`;
      return rows.map((r) => String(r.project_id));
    },

    async listDeliveredProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const ids = projectIds ? [...new Set(projectIds)] : null;
      const rows = await q<Array<{ project_id: string }>>`
        SELECT DISTINCT c.project_id FROM confirmation c
        WHERE c.kind = 'OUTCOME_COLLECTION_CONFIRMATION' AND c.result = 'CONFIRMED'
          AND c.project_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
          AND (${ids}::uuid[] IS NULL OR c.project_id = ANY(${ids}::uuid[]))`;
      return rows.map((r) => String(r.project_id));
    },
  };
}
