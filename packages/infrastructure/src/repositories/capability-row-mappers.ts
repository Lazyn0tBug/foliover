import type { AssetMetadata } from '../../../domain/src/common/extensions.ts';
import type {
  Achievement,
  AchievementStatus,
  AchievementType,
  Capability,
  CapabilityAvailabilityOverride,
  CapabilityEntryKind,
  CapabilityList,
  CapabilityListEntry,
  CapabilityRelation,
  CapabilityRelationType,
  CapabilityType,
  EntryResolution,
} from '../../../domain/src/capability/types.ts';
import type { RowCodec } from './row-mappers.ts';

type Row = Record<string, any>;

/** 能力与成果库行转换，SQLite 与 PostgreSQL 共用。 */
export function createCapabilityRowMappers(c: RowCodec) {
  function mapListRow(r: Row): CapabilityList {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      materialId: r.material_id ? String(r.material_id) : null,
      note: r.note === null || r.note === undefined ? null : String(r.note),
      uploadedBy: r.uploaded_by ? String(r.uploaded_by) : null,
      uploadedAt: c.time(r.uploaded_at),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapEntryRow(r: Row): CapabilityListEntry {
    return {
      id: String(r.id),
      listId: String(r.list_id),
      name: String(r.name),
      entryKind: String(r.entry_kind) as CapabilityEntryKind,
      typeCode: String(r.type_code),
      description:
        r.description === null || r.description === undefined ? null : String(r.description),
      version: r.version === null || r.version === undefined ? null : String(r.version),
      registrationNo:
        r.registration_no === null || r.registration_no === undefined
          ? null
          : String(r.registration_no),
      registeredAt:
        r.registered_at === null || r.registered_at === undefined ? null : String(r.registered_at),
      resolution: r.resolution ? (String(r.resolution) as EntryResolution) : null,
      targetCapabilityId: r.target_capability_id ? String(r.target_capability_id) : null,
      status: String(r.status) as 'PENDING' | 'REGISTERED',
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapCapabilityRow(r: Row): Capability {
    return {
      id: String(r.id),
      capabilityType: String(r.capability_type) as CapabilityType,
      name: String(r.name),
      description: String(r.description ?? ''),
      version: r.version === null || r.version === undefined ? null : String(r.version),
      previousVersionId: r.previous_version_id ? String(r.previous_version_id) : null,
      sourceProjectId: String(r.source_project_id),
      sourceEntryId: r.source_entry_id ? String(r.source_entry_id) : null,
      availabilityOverride: r.availability_override
        ? (String(r.availability_override) as CapabilityAvailabilityOverride)
        : null,
      metadata: c.json<AssetMetadata>('capability.metadata_json', r.metadata_json, {}),
      createdBy: String(r.created_by),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  function mapRelationRow(r: Row): CapabilityRelation {
    return {
      id: String(r.id),
      fromCapabilityId: String(r.from_capability_id),
      toCapabilityId: String(r.to_capability_id),
      relationType: String(r.relation_type) as CapabilityRelationType,
      createdBy: String(r.created_by),
      createdAt: c.timeRequired(r.created_at),
    };
  }

  function mapAchievementRow(r: Row): Achievement {
    return {
      id: String(r.id),
      achievementType: String(r.achievement_type) as AchievementType,
      title: String(r.title),
      status: String(r.status) as AchievementStatus,
      registrationNo:
        r.registration_no === null || r.registration_no === undefined
          ? null
          : String(r.registration_no),
      registeredAt:
        r.registered_at === null || r.registered_at === undefined ? null : String(r.registered_at),
      sourceProjectId: String(r.source_project_id),
      sourceEntryId: r.source_entry_id ? String(r.source_entry_id) : null,
      metadata: c.json<AssetMetadata>('achievement.metadata_json', r.metadata_json, {}),
      createdBy: String(r.created_by),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  return { mapListRow, mapEntryRow, mapCapabilityRow, mapRelationRow, mapAchievementRow };
}
