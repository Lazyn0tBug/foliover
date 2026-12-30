/**
 * 请求体·项目、活动与评审执行（routes-projects-reviews.ts，前端 projects.ts / executions.ts）。
 */
import { z } from 'zod';
import type { MaterialRef } from '../../../domain/src/research/types.ts';
import type { HybridRubricSchemaDTO } from '../../../rubric-core/src/hybrid-types.ts';
import {
  ActivityTypeSchema,
  domainChecked,
  idList,
  ItemScoreSchema,
  nullableText,
  optionalId,
  optionalText,
  required,
  uuidId,
  VisibilityScopeSchema,
} from './fields.ts';

export const projectRequests = {
  /** 清理资料：一个版本，或整份资料（全部版本） */
  removeMaterial: z.object({
    scope: z.enum(['VERSION', 'COPY'], { error: '清理范围须为一个版本或整份资料' }),
  }),
  /** 立项确认：已立项或未立项；已立项须至少选 1 份依据资料，未立项须填说明 */
  registerInitiationConfirmation: z.object({
    result: z.enum(['INITIATED', 'NOT_INITIATED'], { error: '立项确认结果须为已立项或未立项' }),
    materialIds: idList('依据资料').optional(),
    note: nullableText('说明'),
  }),
  createProject: z.object({
    projectCode: optionalText('项目编号'),
    name: optionalText('项目名称'),
    deptCode: optionalText('部门'),
    industryCode: optionalText('行业'),
    ownerId: optionalId('负责人'),
    visibilityScope: VisibilityScopeSchema.optional(),
    memberIds: idList('成员').optional(),
    description: nullableText('项目描述'),
    projectSetId: uuidId('项目集'),
  }),
  updateProject: z.object({
    visibilityScope: VisibilityScopeSchema.optional(),
    name: optionalText('项目名称'),
    description: nullableText('项目描述'),
    /** 项目建立后不换项目集：带上这一项就拒绝 */
    projectSetId: z.never({ error: '项目建立后不能更换项目集' }).optional(),
  }),
  setProjectMembers: z.object({
    members: z.array(
      z.looseObject({
        userId: uuidId('成员'),
        role: z.enum(['OWNER', 'MEMBER'], { error: '成员角色必须为 OWNER 或 MEMBER' }).optional(),
      }),
      { error: 'members 必须为数组' },
    ),
  }),
  createActivity: z.object({
    title: optionalText('活动标题'),
    stageCode: optionalText('所属阶段'),
    activityType: ActivityTypeSchema.optional(),
    dependsOnActivityId: optionalId('前置活动'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
    sortOrder: z.number().int().optional(),
    description: nullableText('活动描述'),
  }),
  updateActivity: z.object({
    title: optionalText('活动标题'),
    stageCode: optionalText('所属阶段'),
    dependsOnActivityId: optionalId('前置活动'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
    sortOrder: z.number().int().optional(),
    baselineId: optionalId('评分模型基线'),
    description: nullableText('活动描述'),
  }),
  /** 评审专家来自任务分派；仍收下 expertUserIds 只为明确拒绝旧客户端。 */
  createExecution: z.object({
    expertUserIds: idList('专家名单').optional(),
    materialsSnapshot: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materialsSnapshot 必须为数组' })
      .optional(),
    baselineId: optionalId('评分模型基线'),
    rubricSnapshot: domainChecked<HybridRubricSchemaDTO>('评分模型快照').optional(),
    sopSnapshot: nullableText('SOP 快照'),
    startImmediately: z.boolean().optional(),
  }),
  updateExecution: z.object({
    expertUserIds: idList('专家名单').optional(),
    materialsSnapshot: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materialsSnapshot 必须为数组' })
      .optional(),
    baselineId: optionalId('评分模型基线'),
    rubricSnapshot: domainChecked<HybridRubricSchemaDTO>('评分模型快照').optional(),
    sopSnapshot: nullableText('SOP 快照'),
  }),
  /** 专家评分 ExpertScoreDTO，只含主观项；值域、必填等按评分模型由 rubric-core 校验 */
  submission: z.object({
    items: z.array(ItemScoreSchema, { error: 'items 必须为数组' }),
    overallComment: optionalText('总体评语'),
  }),
  /**
   * 客观数据录入（ObjectiveValuesDTO），按评估项整条覆盖。
   * 这里只校验类型；个数范围、「/」规则与公式求值由领域层校验，并逐项指出错误。
   */
  objectiveValues: z.object({
    values: z.array(
      z.object({
        itemId: required('评估项'),
        notApplicable: z.boolean({ error: '「/」标记必须为布尔值' }).optional(),
        target: z.number({ error: '应完成必须为数字' }).nullish(),
        actual: z.number({ error: '已完成必须为数字' }).nullish(),
        comment: optionalText('说明'),
      }),
      { error: 'values 必须为数组' },
    ),
  }),
  reason: z.object({
    reason: optionalText('原因'),
  }),
  /** 登记研发中止：原因必填，可以附上本项目的资料 */
  registerTermination: z.object({
    reason: required('中止原因'),
    materialIds: idList('依据资料').optional(),
  }),
  revokeTermination: z.object({
    reason: required('撤销原因'),
  }),
  replaceExpert: z.object({
    newUserId: uuidId('替换专家'),
    reason: optionalText('原因'),
  }),
  completeExecution: z.object({
    summaryComment: nullableText('结论评语'),
  }),
} as const;
