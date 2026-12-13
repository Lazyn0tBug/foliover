/**
 * V3 Ontology-Lite retained domain/persistence types (physical tables deferred to V3 per DOC-04-DB §3.5).
 */
export interface CapabilityAssetRow {
  id: string;
  capCode: string;
  name: string;
  summary: string;
  capLevel: 'ATOMIC' | 'COMPOSITE' | 'PLATFORM';
  status: 'DRAFT' | 'ACTIVE' | 'DEPRECATED' | 'MERGED';
  sourceProjectId?: string | null;
  producerDept: string;
  ownerDept: string;
  ownerUserId?: string | null;
  deliveryForm: 'SERVICE_API' | 'SDK_LIB' | 'DATA_MODEL' | 'ALGORITHM' | 'COMPONENT' | 'OTHER';
  techStackJson: Record<string, unknown>;
  dependencySpecJson: Record<string, unknown>;
  interfaceSpecJson: Record<string, unknown>;
  visibilityScope: 'PUBLIC_INTERNAL' | 'DEPT_ONLY' | 'RESTRICTED';
  createdAt: string;
  updatedAt: string;
}

export interface EntityLinkRow {
  id: string;
  sourceType: 'PROJECT' | 'ARTIFACT' | 'CAPABILITY' | 'TECH_COMPONENT';
  sourceId: string;
  relationType:
    | 'PRODUCES'
    | 'DEPENDS_ON'
    | 'EVOLVES_FROM'
    | 'REUSES'
    | 'OVERLAPS_WITH'
    | 'SUPERSEDES';
  targetType: 'PROJECT' | 'ARTIFACT' | 'CAPABILITY' | 'TECH_COMPONENT';
  targetId: string;
  propertiesJson: Record<string, unknown>;
  confidence: number;
  isVerified: boolean;
  createdBy?: string | null;
  createdAt: string;
}
