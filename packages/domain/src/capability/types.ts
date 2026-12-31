/**
 * 能力与成果领域模型（DOC-02 §4.8）：
 * 相对独立的能力与成果库域，仅通过 sourceProjectId 轻引用项目，与研发评审/检查主线解耦。
 */
import type { AssetMetadata } from '../common/extensions.ts';

export type CapabilityEntryKind = 'CAPABILITY' | 'ACHIEVEMENT';
export type CapabilityType = 'MODULE' | 'AGENT' | 'BUSINESS_MODEL' | 'OTHER';
export type AchievementType = 'PATENT' | 'SOFTWARE_COPYRIGHT' | 'OTHER';
export type EntryResolution = 'NEW' | 'NEW_VERSION' | 'LINK';
export type CapabilityRelationType = 'DEPENDS_ON' | 'DERIVED_FROM' | 'REUSES';
export type CapabilityAvailabilityBasis = 'INITIAL_ACCEPTANCE' | 'FINAL_ACCEPTANCE';
export type CapabilityAvailability = 'PLANNED' | 'AVAILABLE' | 'DEPRECATED' | 'UNAVAILABLE';
export type CapabilityAvailabilityOverride = 'AVAILABLE' | 'DEPRECATED' | 'UNAVAILABLE';
export type AchievementStatus = 'APPLYING' | 'GRANTED' | 'INVALID';

export const CAPABILITY_AVAILABILITY_LABELS: Record<CapabilityAvailability, string> = {
  PLANNED: '规划/研发中',
  AVAILABLE: '可用',
  DEPRECATED: '已停用',
  UNAVAILABLE: '不可用',
};

export const ACHIEVEMENT_STATUS_LABELS: Record<AchievementStatus, string> = {
  APPLYING: '申请/受理中',
  GRANTED: '已获证/可用',
  INVALID: '已失效',
};

export const CAPABILITY_TYPE_LABELS: Record<CapabilityType, string> = {
  MODULE: '可复用模块',
  AGENT: 'Agent',
  BUSINESS_MODEL: '业务模型',
  OTHER: '其他能力',
};

export const ACHIEVEMENT_TYPE_LABELS: Record<AchievementType, string> = {
  PATENT: '专利',
  SOFTWARE_COPYRIGHT: '软件著作权',
  OTHER: '其他成果',
};

export const RELATION_TYPE_LABELS: Record<CapabilityRelationType, string> = {
  DEPENDS_ON: '依赖',
  DERIVED_FROM: '派生自',
  REUSES: '复用',
};

export interface CapabilityList {
  id: string;
  projectId: string;
  materialId: string | null;
  note: string | null;
  uploadedBy: string | null;
  uploadedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CapabilityListEntry {
  id: string;
  listId: string;
  name: string;
  entryKind: CapabilityEntryKind;
  typeCode: string;
  description: string | null;
  version: string | null;
  registrationNo: string | null;
  registeredAt: string | null;
  resolution: EntryResolution | null;
  targetCapabilityId: string | null;
  status: 'PENDING' | 'REGISTERED';
  createdAt: string;
  updatedAt: string;
}

export interface Capability {
  id: string;
  capabilityType: CapabilityType;
  name: string;
  description: string;
  version: string | null;
  previousVersionId: string | null;
  sourceProjectId: string;
  sourceEntryId: string | null;
  availabilityOverride: CapabilityAvailabilityOverride | null;
  metadata?: AssetMetadata;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CapabilityRelation {
  id: string;
  fromCapabilityId: string;
  toCapabilityId: string;
  relationType: CapabilityRelationType;
  createdBy: string;
  createdAt: string;
}

export interface Achievement {
  id: string;
  achievementType: AchievementType;
  title: string;
  status: AchievementStatus;
  registrationNo: string | null;
  registeredAt: string | null;
  sourceProjectId: string;
  sourceEntryId: string | null;
  metadata?: AssetMetadata;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
