/**
 * 请求体·跨项目评审与评审的评分模型（routes-reviews.ts / routes-stages-rubrics.ts，前端 reviews.ts / rubrics.ts）。
 */
import { z } from 'zod';
import type { MaterialRef } from '../../../domain/src/skeleton/types.ts';
import type {
  HybridRubricSchemaDTO,
  HybridSimulationCaseInput,
} from '../../../rubric-core/src/hybrid-types.ts';
import { domainChecked, idList, optionalId, optionalText, required } from './fields.ts';

/** 基线的修订号：页面载入时看到的修订号，保存与确认时带回比对。 */
const revisionField = z
  .number({ error: '缺少修订号 revision' })
  .int({ error: '修订号必须为整数' })
  .min(1, { error: '修订号必须为正整数' });

export const reviewRequests = {
  /**
   * 新建评审：阶段取自种类；每个项目生成一个评审项。派生自往次评审（复制其已冻结的评审基线）
   * 与选用一份基线（初始基线或已冻结的评审基线）二选一，都不传即不带评分模型（稍后导入）。
   */
  createReview: z.object({
    title: required('评审标题'),
    kindCode: required('评审种类'),
    derivedFromReviewId: optionalId('派生来源评审'),
    baselineId: optionalId('评分模型基线'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
    projectIds: idList('项目').optional(),
  }),
  /** 修改评审：改选基线仅在评审尚未开评时可做（再评规则在评分模型里改）。 */
  updateReview: z.object({
    title: optionalText('评审标题'),
    baselineId: optionalId('评分模型基线'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
  }),
  /** 设置评审包含的项目（整表）：新增的项目生成评审项，移出的项目删除尚未开评的评审项。 */
  setReviewProjects: z.object({
    projectIds: idList('项目'),
  }),
  /** 废弃筹备中的评审（删除），须填原因。 */
  discardReview: z.object({
    reason: required('废弃原因'),
  }),
  /**
   * 修改评审的临时基线：revision 须等于当前修订号（否则 409 VERSION_CONFLICT）；
   * 公式允许有错误，错误随响应返回。
   */
  updateReviewRubric: z.object({
    revision: revisionField,
    schemaJson: domainChecked<HybridRubricSchemaDTO>('schemaJson'),
    sopMarkdown: optionalText('SOP'),
  }),
  /** 确认基线（评审的临时基线或评分模型的初始基线）：确认的就是这个修订号的内容。 */
  confirmRubricBaseline: z.object({
    revision: revisionField,
  }),
  /** 在评分模型页手工新建：建立评分模型与初始基线（未确认），编码由系统生成。 */
  createRubric: z.object({
    name: required('评分模型名称').max(128, { error: '评分模型名称不能超过 128 字' }),
    schemaJson: domainChecked<HybridRubricSchemaDTO>('schemaJson').optional(),
    sopMarkdown: optionalText('SOP'),
  }),
  /** 修改初始基线；name 给出时同时改评分模型名称。 */
  updateInitialBaseline: z.object({
    revision: revisionField,
    name: optionalText('评分模型名称'),
    schemaJson: domainChecked<HybridRubricSchemaDTO>('schemaJson'),
    sopMarkdown: optionalText('SOP'),
  }),
  simulateRubric: z.object({
    schemaJson: domainChecked<HybridRubricSchemaDTO>('schemaJson').optional(),
    sampleCases: z
      .array(domainChecked<HybridSimulationCaseInput>('模拟案例'), {
        error: 'sampleCases 必须为数组',
      })
      .optional(),
  }),
  rubricCopilotChat: z.object({
    message: required('对话内容'),
    currentSchemaJson: domainChecked<HybridRubricSchemaDTO>('currentSchemaJson').optional(),
    currentSopMarkdown: optionalText('当前 SOP'),
    historyMessages: z
      .array(
        z.looseObject({
          role: z.enum(['user', 'assistant'], { error: '对话角色必须为 user 或 assistant' }),
          content: z.string({ error: '对话内容必须为字符串' }),
        }),
        { error: 'historyMessages 必须为数组' },
      )
      .optional(),
  }),
} as const;
