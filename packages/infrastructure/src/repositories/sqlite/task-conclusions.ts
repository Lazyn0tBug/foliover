import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import type { TaskConclusionRepository } from '../../../../domain/src/ports/task-conclusions.ts';
import { createConfirmationRowMappers } from '../confirmation-row-mappers.ts';
import { sqliteRowCodec } from './row-mappers.ts';

const { mapConclusionRow, mapTerminationRow } = createConfirmationRowMappers(sqliteRowCodec);

type Row = Record<string, any>;

const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

const sortByTime = <T extends { registeredAt: string; id: string }>(rows: T[]) =>
  rows.sort((a, b) => a.registeredAt.localeCompare(b.registeredAt) || a.id.localeCompare(b.id));

/** 任务项结论（task_item_conclusion）与项目终止登记（project_termination）的 SQLite 实现。 */
export function createTaskConclusionRepository(db: DbClient): TaskConclusionRepository {
  async function listByTargets(
    targetType: Parameters<TaskConclusionRepository['listByTargets']>[0],
    targetIds: readonly string[],
  ) {
    if (targetType !== 'PROJECT' || targetIds.length === 0) return [];
    const ph = marks(targetIds.length);
    const conclusions = (
      db
        .prepare(
          `SELECT * FROM task_item_conclusion WHERE project_id IN (${ph}) ORDER BY registered_at ASC, id ASC`,
        )
        .all(...targetIds) as Row[]
    ).map(mapConclusionRow);
    const terminations = (
      db
        .prepare(
          `SELECT * FROM project_termination WHERE project_id IN (${ph}) ORDER BY registered_at ASC, id ASC`,
        )
        .all(...targetIds) as Row[]
    ).map(mapTerminationRow);
    return sortByTime([...conclusions, ...terminations]);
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
        db.prepare(
          `INSERT INTO project_termination
             (id, project_id, termination_kind, reason, material_refs_json, registered_by, registered_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          c.id,
          c.projectId ?? c.targetId,
          terminationKind,
          c.note ?? '',
          JSON.stringify(c.materials),
          c.registeredBy,
          c.registeredAt,
        );
        return;
      }
      db.prepare(
        `INSERT INTO task_item_conclusion
           (id, task_id, project_id, conclusion_kind, result, material_refs_json, note, detail_json, supersedes_id, registered_by, registered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        c.id,
        c.taskId ?? null,
        c.projectId ?? c.targetId,
        c.kind,
        c.result,
        JSON.stringify(c.materials),
        c.note,
        JSON.stringify(c.detail ?? {}),
        c.supersedesId,
        c.registeredBy,
        c.registeredAt,
      );
    },

    listByTargets,

    async listByProject(projectId) {
      return listByTargets('PROJECT', [projectId]);
    },

    async listTerminatedProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const inSql = projectIds ? `AND project_id IN (${marks(projectIds.length)})` : '';
      const rows = db
        .prepare(
          `SELECT DISTINCT project_id FROM project_termination
           WHERE termination_kind = 'RESEARCH_TERMINATION' ${inSql}`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },

    async listProjectInitiationStates(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const inSql = projectIds ? `AND c.project_id IN (${marks(projectIds.length)})` : '';
      const inTermSql = projectIds ? `AND project_id IN (${marks(projectIds.length)})` : '';
      const conclusions = db
        .prepare(
          `SELECT c.project_id, c.result FROM task_item_conclusion c
           WHERE c.conclusion_kind = 'INITIATION_CONFIRMATION'
             AND NOT EXISTS (SELECT 1 FROM task_item_conclusion s WHERE s.supersedes_id = c.id) ${inSql}
           ORDER BY c.registered_at ASC, c.id ASC`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string; result: string }>;
      const terms = db
        .prepare(
          `SELECT project_id FROM project_termination
           WHERE termination_kind IN ('INITIATION_RETURN', 'INITIATION_WITHDRAW') ${inTermSql}`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string }>;

      const byProject = new Map<
        string,
        { initiation: 'INITIATED' | 'NOT_INITIATED' | null; initiationTerminated: boolean }
      >();
      for (const r of conclusions) {
        const cur = byProject.get(r.project_id) ?? {
          initiation: null,
          initiationTerminated: false,
        };
        cur.initiation = r.result === 'INITIATED' ? 'INITIATED' : 'NOT_INITIATED';
        byProject.set(r.project_id, cur);
      }
      for (const r of terms) {
        const cur = byProject.get(r.project_id) ?? {
          initiation: null,
          initiationTerminated: false,
        };
        cur.initiationTerminated = true;
        byProject.set(r.project_id, cur);
      }
      return [...byProject.entries()].map(([projectId, s]) => ({ projectId, ...s }));
    },

    async listInitialTestConfirmedProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const inSql = projectIds ? `AND c.project_id IN (${marks(projectIds.length)})` : '';
      const rows = db
        .prepare(
          `SELECT DISTINCT c.project_id FROM task_item_conclusion c
           WHERE c.conclusion_kind = 'INITIAL_TEST_CONFIRMATION' AND c.result = 'PASSED'
             AND NOT EXISTS (SELECT 1 FROM task_item_conclusion s WHERE s.supersedes_id = c.id) ${inSql}`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },

    async listDeliveredProjectIds(projectIds) {
      if (projectIds && projectIds.length === 0) return [];
      const inSql = projectIds ? `AND c.project_id IN (${marks(projectIds.length)})` : '';
      const rows = db
        .prepare(
          `SELECT DISTINCT c.project_id FROM task_item_conclusion c
           WHERE c.conclusion_kind = 'OUTCOME_COLLECTION_CONFIRMATION' AND c.result = 'CONFIRMED'
             AND NOT EXISTS (SELECT 1 FROM task_item_conclusion s WHERE s.supersedes_id = c.id) ${inSql}`,
        )
        .all(...(projectIds ?? [])) as Array<{ project_id: string }>;
      return rows.map((r) => r.project_id);
    },
  };
}
