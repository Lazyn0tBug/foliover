/**
 * 请求体·跨项目评审与评审的评分模型（routes-reviews.ts / routes-stages-rubrics.ts，前端 reviews.ts / rubrics.ts）。
 */
import { z } from 'zod';
import type { MaterialRef } from '../../../domain/src/research/types.ts';
import type {
  HybridRubricSchemaDTO,
  HybridSimulationCaseInput,
} from '../../../rubric-core/src/hybrid-types.ts';
import {
  domainChecked,
  idList,
  uuidId,
  nullableText,
  optionalId,
  optionalText,
  required,
} from './fields.ts';

/** 基线的修订号：页面载入时看到的修订号，保存与确认时带回比对。 */
const revisionField = z
  .number({ error: '缺少修订号 revision' })
  .int({ error: '修订号必须为整数' })
  .min(1, { error: '修订号必须为正整数' });

export const reviewRequests = {
  /**
   * 评审确认：确认依据是签字材料的须选本项目的签字材料；更正原来的确认时带上它的编号。
   * 依据资料是否属于本项目、是否是签字材料由领域层核对。
   */
  confirmReviewRound: z.object({
    materialIds: idList('依据资料').optional(),
    note: nullableText('说明'),
    supersedesId: optionalId('更正的确认'),
  }),
  /**
   * 评审会：一场会议或一次组织，只登记线下安排好的；时间为 ISO 时间或空，
   * 方式线下或线上。新建时可以带上日程（不带则排入还没有结论、没有在等开评的评审项）。
   */
  createReviewSession: z.object({
    title: optionalText('评审会名称'),
    scheduledAt: nullableText('时间'),
    mode: z.enum(['OFFLINE', 'ONLINE'], { error: '方式只能是线下或线上' }).nullish(),
    location: nullableText('地点'),
    note: nullableText('说明'),
    items: z
      .array(z.object({ activityId: uuidId('评审项'), plannedAt: nullableText('计划时间') }), {
        error: '日程必须为数组',
      })
      .optional(),
  }),
  updateReviewSession: z.object({
    title: optionalText('评审会名称'),
    scheduledAt: nullableText('时间'),
    mode: z.enum(['OFFLINE', 'ONLINE'], { error: '方式只能是线下或线上' }).nullish(),
    location: nullableText('地点'),
    note: nullableText('说明'),
  }),
  /** 在一场里排进评审项，或改计划时间 */
  addSessionItems: z.object({
    items: z.array(
      z.object({ activityId: uuidId('评审项'), plannedAt: nullableText('计划时间') }),
      { error: '日程必须为数组' },
    ),
  }),
  updateSessionItem: z.object({ plannedAt: nullableText('计划时间') }),
  /** 取消日程：原因必填（领域层校验） */
  cancelSessionItem: z.object({ reason: nullableText('取消原因') }),
  /** 修改评审：改选基线仅在评审尚未开评时可做（再评规则在评分模型里改）。 */
  updateReview: z.object({
    title: optionalText('评审标题'),
    baselineId: optionalId('评分模型基线'),
    reviewModelId: optionalId('评审模型'),
    expertGroupId: optionalId('专家组'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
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
  /** 把已开评评审的基线存为评分模型；名称默认取评审标题。 */
  saveBaselineAsRubric: z.object({
    name: optionalText('评分模型名称'),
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
