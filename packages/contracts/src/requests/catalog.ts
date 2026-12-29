/**
 * 请求体·项目集（routes-stages-rubrics.ts / routes-project-sets-kinds.ts，前端 catalog.ts）。
 */
import { z } from 'zod';
import { nullableText, optionalText, required } from './fields.ts';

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
} as const;
