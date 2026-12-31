import type { ConclusionDetail } from '../../../domain/src/common/extensions.ts';
import type {
  Confirmation,
  ConfirmationKind,
  ConfirmationMaterialRef,
} from '../../../domain/src/tasks/confirmations.ts';
import type { RowCodec } from './row-mappers.ts';

type Row = Record<string, any>;

/** 任务项结论与项目终止登记的行转换，两种数据库共用一份，差异由 RowCodec 提供。 */
export function createConfirmationRowMappers(c: RowCodec) {
  function mapConclusionRow(r: Row): Confirmation {
    const projectId = String(r.project_id);
    return {
      id: String(r.id),
      kind: String(r.conclusion_kind) as ConfirmationKind,
      targetType: 'PROJECT',
      targetId: projectId,
      projectId,
      taskId: r.task_id ? String(r.task_id) : null,
      result: String(r.result),
      basis: null,
      materials: c.json<ConfirmationMaterialRef[]>('material_refs_json', r.material_refs_json, []),
      note: r.note === null || r.note === undefined ? null : String(r.note),
      detail: c.json<ConclusionDetail>('task_item_conclusion.detail_json', r.detail_json, {}),
      supersedesId: r.supersedes_id ? String(r.supersedes_id) : null,
      registeredBy: String(r.registered_by),
      registeredAt: c.timeRequired(r.registered_at),
    };
  }

  function mapTerminationRow(r: Row): Confirmation {
    const projectId = String(r.project_id);
    const tk = String(r.termination_kind);
    return {
      id: String(r.id),
      kind: tk === 'RESEARCH_TERMINATION' ? 'RESEARCH_TERMINATION' : 'INITIATION_TERMINATION',
      targetType: 'PROJECT',
      targetId: projectId,
      projectId,
      result:
        tk === 'RESEARCH_TERMINATION'
          ? 'TERMINATED'
          : tk === 'INITIATION_RETURN'
            ? 'RETURNED'
            : 'WITHDRAWN',
      basis: null,
      materials: c.json<ConfirmationMaterialRef[]>('material_refs_json', r.material_refs_json, []),
      note: String(r.reason),
      supersedesId: null,
      registeredBy: String(r.registered_by),
      registeredAt: c.timeRequired(r.registered_at),
    };
  }

  return { mapConclusionRow, mapTerminationRow };
}
