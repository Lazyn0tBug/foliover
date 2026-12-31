import { z } from 'zod';
import { required, uuidId } from './fields.ts';

const CapabilityTypeSchema = z.enum(['MODULE', 'AGENT', 'BUSINESS_MODEL', 'OTHER']);
const AchievementTypeSchema = z.enum(['PATENT', 'SOFTWARE_COPYRIGHT', 'OTHER']);
const AchievementStatusSchema = z.enum(['APPLYING', 'GRANTED', 'INVALID']);
const EntryKindSchema = z.enum(['CAPABILITY', 'ACHIEVEMENT']);
const EntryResolutionSchema = z.enum(['NEW', 'NEW_VERSION', 'LINK']);
const RelationTypeSchema = z.enum(['DEPENDS_ON', 'DERIVED_FROM', 'REUSES']);
const AvailabilityBasisSchema = z.enum(['INITIAL_ACCEPTANCE', 'FINAL_ACCEPTANCE']);
const AvailabilityOverrideSchema = z.enum(['AVAILABLE', 'DEPRECATED', 'UNAVAILABLE']);

export const capabilityRequests = {
  confirmOutcomeCollection: z.object({
    materialIds: z.array(uuidId('依据资料')).optional(),
    note: z.string().max(500).nullable().optional(),
    supersedesId: uuidId('原确认登记').nullable().optional(),
  }),
  uploadCapabilityList: z.object({
    materialId: uuidId('清单文件').nullable().optional(),
    note: z.string().max(500).nullable().optional(),
    entries: z.array(
      z.object({
        name: required('条目名称不能为空').max(200),
        entryKind: EntryKindSchema,
        typeCode: required('类型不能为空').max(32),
        description: z.string().max(1000).nullable().optional(),
        version: z.string().max(64).nullable().optional(),
        registrationNo: z.string().max(128).nullable().optional(),
        registeredAt: z.string().max(32).nullable().optional(),
      }),
    ),
  }),
  resolveCapabilityEntry: z.object({
    resolution: EntryResolutionSchema,
    targetCapabilityId: uuidId('指向能力').nullable().optional(),
  }),
  registerCapabilityList: z.object({
    relations: z
      .array(
        z.object({
          fromCapabilityId: uuidId('起点能力'),
          toCapabilityId: uuidId('终点能力'),
          relationType: RelationTypeSchema,
        }),
      )
      .optional(),
  }),
  updateCapabilitySettings: z.object({
    availabilityBasis: AvailabilityBasisSchema,
  }),
  createCapability: z.object({
    capabilityType: CapabilityTypeSchema,
    name: required('能力名称不能为空').max(200),
    description: z.string().max(2000).optional(),
    version: z.string().max(64).nullable().optional(),
    previousVersionId: uuidId('上一版本能力').nullable().optional(),
    sourceProjectId: uuidId('来源项目'),
  }),
  updateCapability: z.object({
    capabilityType: CapabilityTypeSchema.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    version: z.string().max(64).nullable().optional(),
    availabilityOverride: AvailabilityOverrideSchema.nullable().optional(),
  }),
  addCapabilityRelation: z.object({
    fromCapabilityId: uuidId('起点能力'),
    toCapabilityId: uuidId('终点能力'),
    relationType: RelationTypeSchema,
  }),
  createAchievement: z.object({
    achievementType: AchievementTypeSchema,
    title: required('成果名称不能为空').max(200),
    status: AchievementStatusSchema.optional(),
    registrationNo: z.string().max(128).nullable().optional(),
    registeredAt: z.string().max(32).nullable().optional(),
    sourceProjectId: uuidId('来源项目'),
  }),
  updateAchievement: z.object({
    achievementType: AchievementTypeSchema.optional(),
    title: z.string().trim().min(1).max(200).optional(),
    status: AchievementStatusSchema.optional(),
    registrationNo: z.string().max(128).nullable().optional(),
    registeredAt: z.string().max(32).nullable().optional(),
  }),
} as const;
