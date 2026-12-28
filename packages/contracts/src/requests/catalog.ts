/**
 * 请求体·环节、项目集与评审种类（routes-stages-rubrics.ts / routes-project-sets-kinds.ts，前端 catalog.ts）。
 */
import { z } from 'zod';
import type { ReviewKindInput } from '../../../domain/src/review/kinds.ts';
import { domainChecked, idList, nullableText, optionalText, required, uuidId } from './fields.ts';

export const catalogRequests = {
  createProjectSet: z.object({
    code: required('项目集编码'),
    name: required('项目集名称'),
    description: nullableText('项目集说明'),
    sortOrder: z.number({ error: '排序号必须为数字' }).int().optional(),
  }),
  updateProjectSet: z.object({
    name: optionalText('项目集名称'),
    description: nullableText('项目集说明'),
    sortOrder: z.number({ error: '排序号必须为数字' }).int().optional(),
  }),
  /** 批量把项目移到另一个项目集；每个项目必属一个项目集，不能移出。 */
  setProjectsProjectSet: z.object({
    projectIds: idList('项目').refine((ids) => ids.length > 0, { error: '至少选择一个项目' }),
    projectSetId: uuidId('项目集'),
  }),
  replaceReviewKinds: z.object({
    kinds: z.array(domainChecked<ReviewKindInput>('评审种类'), { error: 'kinds 必须为数组' }),
  }),
} as const;
