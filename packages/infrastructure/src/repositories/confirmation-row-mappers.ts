import type {
  Confirmation,
  ConfirmationBasis,
  ConfirmationKind,
  ConfirmationMaterialRef,
  ConfirmationTargetType,
} from '../../../domain/src/tasks/confirmations.ts';
import type { RowCodec } from './row-mappers.ts';

type Row = Record<string, any>;

/** 确认登记的行转换，两种数据库共用一份，差异由 RowCodec 提供。 */
export function createConfirmationRowMappers(c: RowCodec) {
  function mapConfirmationRow(r: Row): Confirmation {
    return {
      id: String(r.id),
      kind: String(r.kind) as ConfirmationKind,
      targetType: String(r.target_type) as ConfirmationTargetType,
      targetId: String(r.target_id),
      projectId: r.project_id ? String(r.project_id) : null,
      result: String(r.result),
      basis: r.basis ? (String(r.basis) as ConfirmationBasis) : null,
      materials: c.json<ConfirmationMaterialRef[]>('material_refs_json', r.material_refs_json, []),
      note: r.note === null || r.note === undefined ? null : String(r.note),
      supersedesId: r.supersedes_id ? String(r.supersedes_id) : null,
      registeredBy: String(r.registered_by),
      registeredAt: c.timeRequired(r.registered_at),
    };
  }
  return { mapConfirmationRow };
}
