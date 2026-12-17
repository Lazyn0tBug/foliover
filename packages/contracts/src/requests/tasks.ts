/**
 * 请求体·任务与分派（routes-tasks.ts，前端 tasks.ts）。
 */
import { z } from 'zod';
import { idList, optionalText, TaskTypeSchema, uuidId } from './fields.ts';

const TaskSourceRefSchema = z.object(
  {
    type: z.enum(['REVIEW'], { error: '无效的任务来源类型' }),
    id: uuidId('任务来源'),
  },
  { error: 'sourceRef 必须为对象' },
);

const DispatchParamsSchema = z.object(
  {
    expertsPerProject: z.number({ error: '每个项目的专家人数必须为数字' }),
    maxProjectsPerExpert: z.number({ error: '每位专家的项目上限必须为数字' }).nullish(),
  },
  { error: 'params 必须为对象' },
);

export const taskRequests = {
  /** 分派预案：只计算不写库。未传项目时为评审内全部未开评项目，未传候选人时为全部在职专家。 */
  dispatchPreview: z.object({
    taskType: TaskTypeSchema.optional(),
    sourceRef: TaskSourceRefSchema,
    projectIds: idList('项目').optional(),
    candidateUserIds: idList('候选专家').optional(),
    params: DispatchParamsSchema,
  }),
  /** 确认预案（可为人工调整后的）：重新校验回避后生成任务。 */
  dispatchConfirm: z.object({
    plan: z.object(
      {
        taskType: TaskTypeSchema.optional(),
        sourceRef: TaskSourceRefSchema,
        params: DispatchParamsSchema,
        projectIds: idList('项目'),
        tasks: z.array(
          z.object({
            title: optionalText('任务标题'),
            assigneeUserId: uuidId('承办人'),
            projectIds: idList('项目'),
          }),
          { error: 'tasks 必须为数组' },
        ),
      },
      { error: 'plan 必须为对象' },
    ),
  }),
  /** 修改任务：改标题，或取消（仅限未锁定的任务）。 */
  updateTask: z.object({
    title: optionalText('任务标题'),
    status: z.enum(['CANCELLED'], { error: '任务只能改为已取消 (CANCELLED)' }).optional(),
  }),
  setTaskProjects: z.object({
    projectIds: idList('项目'),
  }),
} as const;
