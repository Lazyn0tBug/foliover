/**
 * 请求体·模板与目录（routes-templates.ts，前端 templates.ts）：任务模板、元任务模板、评审模型、
 * 材料名录与材料集。只检查形状；业务规则由 domain/tasks/、domain/materials/、
 * domain/review/review-models.ts 校验。
 */
import { z } from 'zod';
import { MaterialRoleSchema, nullableText, uuidId } from './fields.ts';

const NatureSchema = z.enum(['DECISIVE', 'ADVISORY'], { error: '无效的评审性质' });
const ReviewModeSchema = z.enum(['EXPERT_GROUP', 'FORMAL_MEETING'], { error: '无效的组织方式' });
const ConfirmBasisSchema = z.enum(['SIGNED_MATERIAL', 'SCORE_RESULT'], { error: '无效的确认依据' });
const intField = (label: string) =>
  z.number({ error: `${label}必须为数字` }).int({ error: `${label}必须为整数` });
const scoreCaps = z.array(z.number({ error: '分数上限必须为数字' }).nullable(), {
  error: '各次分数上限必须为数组',
});

const reviewModelFields = {
  name: z.string({ error: '评审模型名称必须为字符串' }),
  nature: NatureSchema,
  reviewMode: ReviewModeSchema,
  // 建议性评审不限次数、不设上限，两项可以不给或为 null
  maxRounds: intField('最多次数').nullish(),
  scoreCaps: scoreCaps.optional(),
  confirmBasis: ConfirmBasisSchema,
  description: nullableText('说明'),
  isActive: z.boolean({ error: '启用必须为是或否' }).optional(),
  sortOrder: intField('次序').optional(),
};

const TaskKindSchema = z.enum(['MANAGEMENT', 'STAGE', 'REVIEW', 'CHECK', 'AFFAIR'], {
  error: '无效的任务种类',
});
const JsonScalarSchema = z.union([z.string(), z.number().finite(), z.boolean(), z.null()]);
const JsonValueSchema = z.union([JsonScalarSchema, z.array(z.string())]);
const TaskConfigSchema = z
  .object({
    requireMaterial: z.boolean().optional(),
    customFields: z
      .array(
        z.object({
          key: z.string(),
          label: z.string(),
          required: z.boolean().optional(),
        }),
      )
      .optional(),
    extra: z.record(z.string(), JsonValueSchema).optional(),
  })
  .optional();
const CheckKindSchema = z.enum(['MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME'], {
  error: '无效的检查种类',
});
const codeList = (label: string) =>
  z.array(z.string({ error: `${label}必须为文字` }), { error: `${label}必须为数组` });
const optionalUuid = (label: string) => z.union([z.literal(''), uuidId(label)]).nullish();

const presetList = z.array(
  z.object({
    metaTaskCode: z.string({ error: '元任务编码必须为字符串' }),
    phase: z.enum(['PREPARE', 'EXECUTE', 'CONFIRM'], { error: '无效的段' }).nullish(),
    sortOrder: intField('元任务次序').optional(),
  }),
  { error: '预设元任务必须为数组' },
);

const taskTemplateFields = {
  name: z.string({ error: '任务模板名称必须为字符串' }),
  taskKind: TaskKindSchema,
  parentCode: z.string({ error: '上级必须为编码' }).nullable(),
  sortOrder: intField('次序').optional(),
  isRequired: z.boolean({ error: '必要性必须为是或否' }).optional(),
  predecessorCodes: codeList('前置任务').optional(),
  checkKind: CheckKindSchema.nullish(),
  confirmOptions: codeList('登记项').optional(),
  config: TaskConfigSchema,
  exitCodes: codeList('结束点').optional(),
  defaultReviewModelId: optionalUuid('默认评审模型'),
  defaultRubricId: optionalUuid('默认评分模型'),
  defaultMaterialSetCode: z.string({ error: '默认材料集必须为编码' }).nullish(),
  usesCommonFlow: z.boolean({ error: '沿用通用流程必须为是或否' }).optional(),
  presetMetaTasks: presetList.optional(),
  isActive: z.boolean({ error: '启用必须为是或否' }).optional(),
};

const metaTaskTemplateFields = {
  name: z.string({ error: '元任务名称必须为字符串' }),
  actor: z.enum(['BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT', 'SYSTEM'], {
    error: '无效的执行人员',
  }),
  provides: codeList('提供的资料').optional(),
  cites: codeList('引用的资料').optional(),
  condition: z
    .enum(['FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE'], {
      error: '无效的适用条件',
    })
    .nullish(),
  completionMode: z
    .enum(['PROVIDED', 'CONFIRMED', 'SYSTEM'], { error: '无效的完成方式' })
    .optional(),
  notifyRoles: z
    .array(z.enum(['BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT'], { error: '无效的通知对象' }), {
      error: '通知对象必须为数组',
    })
    .optional(),
  notifyAt: z.enum(['START', 'DONE'], { error: '无效的通知时机' }).nullish(),
  note: nullableText('说明').optional(),
  materialRole: MaterialRoleSchema,
  sortOrder: intField('次序').optional(),
  isActive: z.boolean({ error: '启用必须为是或否' }).optional(),
};

const ConditionSchema = z
  .enum(['FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE'], {
    error: '无效的适用条件',
  })
  .nullish();

const materialKindFields = {
  name: z.string({ error: '材料名称必须为字符串' }),
  tags: codeList('标签').optional(),
  defaultSubmitter: z
    .enum(['PROJECT_MEMBER', 'BIZ_ADMIN'], { error: '无效的默认提交方' })
    .optional(),
  suggestedStages: codeList('适用环节').optional(),
  suggestedTaskKinds: codeList('适用任务种类').optional(),
  condition: ConditionSchema,
  note: nullableText('说明').optional(),
  sortOrder: intField('次序').optional(),
  isActive: z.boolean({ error: '启用必须为是或否' }).optional(),
};

const materialSetFields = {
  name: z.string({ error: '材料集名称必须为字符串' }),
  description: nullableText('说明').optional(),
  entries: z
    .array(
      z.object({
        materialKindCode: z.string({ error: '材料必须为编码' }),
        required: z.boolean({ error: '必需必须为是或否' }).optional(),
        note: nullableText('说明').optional(),
      }),
      { error: '材料集的条目必须为数组' },
    )
    .optional(),
  sortOrder: intField('次序').optional(),
  isActive: z.boolean({ error: '启用必须为是或否' }).optional(),
};

export const templateRequests = {
  createTaskTemplate: z.object({
    code: z.string({ error: '任务模板编码必须为字符串' }),
    ...taskTemplateFields,
  }),
  /** 修改任务模板：只提交要改的项，编码不可改 */
  updateTaskTemplate: z.object(taskTemplateFields).partial(),
  createMetaTaskTemplate: z.object({
    code: z.string({ error: '元任务编码必须为字符串' }),
    ...metaTaskTemplateFields,
  }),
  /** 修改元任务模板：只提交要改的项，编码不可改 */
  updateMetaTaskTemplate: z.object(metaTaskTemplateFields).partial(),
  /** 修改通用流程：整个列表一起保存 */
  updateCommonFlow: z.object({ presetMetaTasks: presetList }),
  createMaterialKind: z.object({
    code: z.string({ error: '材料编码必须为字符串' }),
    ...materialKindFields,
  }),
  /** 修改名录里的材料：只提交要改的项，编码不可改 */
  updateMaterialKind: z.object(materialKindFields).partial(),
  createMaterialSet: z.object({
    code: z.string({ error: '材料集编码必须为字符串' }),
    ...materialSetFields,
  }),
  /** 修改材料集：只提交要改的项，条目整份保存，编码不可改 */
  updateMaterialSet: z.object(materialSetFields).partial(),
  createReviewModel: z.object(reviewModelFields),
  /** 修改评审模型：只提交要改的项，编码不可改 */
  updateReviewModel: z.object(reviewModelFields).partial(),
} as const;
