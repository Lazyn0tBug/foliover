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

export const reviewRequests = {
  /**
   * 新建评审：阶段取自种类；每个项目生成一个评审项。派生自往次评审（带出其已完成的版本）
   * 与选用一个完成版本二选一，都不传即不带评分模型（稍后导入）；评审种类不再带默认值。
   */
  createReview: z.object({
    title: required('评审标题'),
    kindCode: required('评审种类'),
    derivedFromReviewId: optionalId('派生来源评审'),
    rubricId: optionalId('评分模型'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
    projectIds: idList('项目').optional(),
  }),
  /** 修改评审：改选评分模型仅在评审尚未开评且持修改锁时可做（再评规则在评分模型里改）。 */
  updateReview: z.object({
    title: optionalText('评审标题'),
    rubricId: optionalId('评分模型'),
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
   * 修改评审的评分模型。首次修改复制所选的完成版本为下一个版本号（编辑中），
   * 之后原地修改；公式允许有错误，错误随响应返回。须持修改锁，不再带修订号。
   */
  updateReviewRubric: z.object({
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
