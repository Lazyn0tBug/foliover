import type { Sql } from 'postgres';
import type { TaskConclusionRepository } from '../../../../domain/src/ports/task-conclusions.ts';
import { createConfirmationRowMappers } from '../confirmation-row-mappers.ts';
import { pgRowCodec } from './row-mappers.ts';

const { mapConclusionRow, mapTerminationRow } = createConfirmationRowMappers(pgRowCodec);

type Row = Record<string, any>;

const sortByTime = <T extends { registeredAt: string; id: string }>(rows: T[]) =>
  rows.sort((a, b) => a.registeredAt.localeCompare(b.registeredAt) || a.id.localeCompare(b.id));

/** 任务项结论（task_item_conclusion）与项目终止登记（project_termination）的 PostgreSQL 实现。 */
export function createTaskConclusionRepository(q: Sql): TaskConclusionRepository {
  async function listByTargets(
    targetType: Parameters<TaskConclusionRepository['listByTargets']>[0],
    targetIds: readonly string[],
  ) {
    if (targetType !== 'PROJECT' || targetIds.length === 0) return [];
    const ids = [...new Set(targetIds)];
    const [conclusions, terminations] = await Promise.all([
      q<Row[]>`
        SELECT * FROM task_item_conclusion
        WHERE project_id = ANY(${ids}::uuid[])
        ORDER BY registered_at ASC, id ASC`,
      q<Row[]>`
        SELECT * FROM project_termination
        WHERE project_id = ANY(${ids}::uuid[])
        ORDER BY registered_at ASC, id ASC`,
    ]);
    return sortByTime([
      ...conclusions.map(mapConclusionRow),
      ...terminations.map(mapTerminationRow),
    ]);
  }

  return {
    async insertConfirmation(c) {
      if (c.kind === 'RESEARCH_TERMINATION' || c.kind === 'INITIATION_TERMINATION') {
        const terminationKind =
          c.kind === 'RESEARCH_TERMINATION'
            ? 'RESEARCH_TERMINATION'
            : c.result === 'RETURNED'
              ? 'INITIATION_RETURN'
              : 'INITIATION_WITHDRAW';
        await q`
          INSERT INTO project_termination
            (id, project_id, termination_kind, reason, material_refs_json, registered_by, registered_at)
          VALUES (${c.id}, ${c.projectId ?? c.targetId}, ${terminationKind}, ${c.note ?? ''},
            ${q.json(c.materials as any)}, ${c.registeredBy}, ${c.registeredAt})`;
        return;
      }
      await q`
        INSERT INTO task_item_conclusion
          (id, task_id, project_id, conclusion_kind, result, material_refs_json, note, detail_json, supersedes_id, registered_by, registered_at)
        VALUES (${c.id}, ${c.taskId ?? null}, ${c.projectId ?? c.targetId}, ${c.kind}, ${c.result},
          ${q.json(c.materials as any)}, ${c.note}, ${q.json((c.detail ?? {}) as any)}, ${c.supersedesId}, ${c.registeredBy}, ${c.registeredAt})`;
    },

    listByTargets,

    async listByProject(projectId) {
      return listByTargets('PROJECT', [projectId]);
    },

    async listTerminatedProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const ids = projectIds ? [...new Set(projectIds)] : null;
      const rows = await q<Array<{ project_id: string }>>`
        SELECT DISTINCT project_id FROM project_termination
        WHERE termination_kind = 'RESEARCH_TERMINATION'
          AND (${ids}::uuid[] IS NULL OR project_id = ANY(${ids}::uuid[]))`;
      return rows.map((r) => String(r.project_id));
    },

    async listProjectInitiationStates(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const ids = projectIds ? [...new Set(projectIds)] : null;
      const [conclusions, terms] = await Promise.all([
        q<Array<{ project_id: string; result: string }>>`
          SELECT c.project_id, c.result FROM task_item_conclusion c
          WHERE c.conclusion_kind = 'INITIATION_CONFIRMATION'
            AND NOT EXISTS (SELECT 1 FROM task_item_conclusion s WHERE s.supersedes_id = c.id)
            AND (${ids}::uuid[] IS NULL OR c.project_id = ANY(${ids}::uuid[]))
          ORDER BY c.registered_at ASC, c.id ASC`,
        q<Array<{ project_id: string }>>`
          SELECT project_id FROM project_termination
          WHERE termination_kind IN ('INITIATION_RETURN', 'INITIATION_WITHDRAW')
            AND (${ids}::uuid[] IS NULL OR project_id = ANY(${ids}::uuid[]))`,
      ]);
      const byProject = new Map<
        string,
        { initiation: 'INITIATED' | 'NOT_INITIATED' | null; initiationTerminated: boolean }
      >();
      for (const r of conclusions) {
        const pid = String(r.project_id);
        const cur = byProject.get(pid) ?? { initiation: null, initiationTerminated: false };
        cur.initiation = r.result === 'INITIATED' ? 'INITIATED' : 'NOT_INITIATED';
        byProject.set(pid, cur);
      }
      for (const r of terms) {
        const pid = String(r.project_id);
        const cur = byProject.get(pid) ?? { initiation: null, initiationTerminated: false };
        cur.initiationTerminated = true;
        byProject.set(pid, cur);
      }
      return [...byProject.entries()].map(([projectId, s]) => ({ projectId, ...s }));
    },

    async listInitialTestConfirmedProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const ids = projectIds ? [...new Set(projectIds)] : null;
      const rows = await q<Array<{ project_id: string }>>`
        SELECT DISTINCT c.project_id FROM task_item_conclusion c
        WHERE c.conclusion_kind = 'INITIAL_TEST_CONFIRMATION' AND c.result = 'PASSED'
          AND NOT EXISTS (SELECT 1 FROM task_item_conclusion s WHERE s.supersedes_id = c.id)
          AND (${ids}::uuid[] IS NULL OR c.project_id = ANY(${ids}::uuid[]))`;
      return rows.map((r) => String(r.project_id));
    },

    async listDeliveredProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const ids = projectIds ? [...new Set(projectIds)] : null;
      const rows = await q<Array<{ project_id: string }>>`
        SELECT DISTINCT c.project_id FROM task_item_conclusion c
        WHERE c.conclusion_kind = 'OUTCOME_COLLECTION_CONFIRMATION' AND c.result = 'CONFIRMED'
          AND NOT EXISTS (SELECT 1 FROM task_item_conclusion s WHERE s.supersedes_id = c.id)
          AND (${ids}::uuid[] IS NULL OR c.project_id = ANY(${ids}::uuid[]))`;
      return rows.map((r) => String(r.project_id));
    },
  };
}
