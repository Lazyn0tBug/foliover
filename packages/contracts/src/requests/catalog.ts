/**
 * 请求体·研发阶段、项目批次与评审种类（routes-stages-rubrics.ts / routes-batches-kinds.ts，前端 catalog.ts）。
 */
import { z } from 'zod';
import type { ReviewKindInput } from '../../../domain/src/activities/review/kinds.ts';
import type { OrderedStageInput } from '../../../domain/src/skeleton/actions.ts';
import { domainChecked, idList, nullableText, optionalText, required, uuidId } from './fields.ts';

export const catalogRequests = {
  replaceStages: z.object({
    stages: z.array(domainChecked<OrderedStageInput>('阶段'), { error: 'stages 必须为数组' }),
  }),
  createBatch: z.object({
    batchCode: required('批次编码'),
    name: required('批次名称'),
    description: nullableText('批次说明'),
    sortOrder: z.number({ error: '排序号必须为数字' }).int().optional(),
  }),
  updateBatch: z.object({
    name: optionalText('批次名称'),
    description: nullableText('批次说明'),
    sortOrder: z.number({ error: '排序号必须为数字' }).int().optional(),
  }),
  /** 批量设置项目批次；batchId 为 null 表示移出批次。 */
  setProjectsBatch: z.object({
    projectIds: idList('项目').refine((ids) => ids.length > 0, { error: '至少选择一个项目' }),
    batchId: z.union([uuidId('项目批次'), z.null()], {
      error: 'batchId 必须为项目批次编号或 null',
    }),
  }),
  replaceReviewKinds: z.object({
    kinds: z.array(domainChecked<ReviewKindInput>('评审种类'), { error: 'kinds 必须为数组' }),
  }),
} as const;
