/**
 * 请求体·项目集的任务树（routes-project-tasks.ts，前端 project-tasks.ts）。
 */
import { z } from 'zod';
import { idList, optionalId, optionalText, required } from './fields.ts';

export const projectTaskRequests = {
  addProjectSetTask: z.object({
    templateCode: required('任务模板'),
    /** 不填时放在模板上级复制出的任务之下 */
    parentId: optionalId('上级任务'),
    name: optionalText('任务名称'),
  }),
  updateProjectSetTask: z.object({
    name: optionalText('任务名称'),
    sortOrder: z.number({ error: '次序必须为数字' }).int().optional(),
    isRequired: z.boolean({ error: '必要性必须为是或否' }).optional(),
    predecessorIds: idList('前置任务').optional(),
    reviewModelId: optionalId('评审模型'),
    rubricId: optionalId('评分模型'),
  }),
  discardProjectSetTask: z.object({
    reason: required('废弃原因'),
  }),
} as const;
