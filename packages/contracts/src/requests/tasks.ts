/**
 * 请求体·任务与分派（routes-tasks.ts，前端 tasks.ts）。
 */
import { z } from 'zod';
import {
  idList,
  nullableText,
  optionalId,
  optionalText,
  required,
  TaskTypeSchema,
  uuidId,
} from './fields.ts';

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
  /** 分派预案：只计算不写库。未传项目时为评审内全部未开评项目，未传候选人时为全部在职专家或所选专家组成员。 */
  dispatchPreview: z.object({
    taskType: TaskTypeSchema.optional(),
    sourceRef: TaskSourceRefSchema,
    projectIds: idList('项目').optional(),
    candidateUserIds: idList('候选专家').optional(),
    expertGroupId: optionalId('专家组'),
    allExpertsAllProjects: z.boolean().optional(),
    params: DispatchParamsSchema,
  }),
  /** 确认预案（可为人工调整后的）：重新校验回避与兼任冲突后生成评审分派。 */
  dispatchConfirm: z.object({
    plan: z.object(
      {
        taskType: TaskTypeSchema.optional(),
        sourceRef: TaskSourceRefSchema,
        params: DispatchParamsSchema,
        projectIds: idList('项目'),
        expertGroupId: optionalId('专家组'),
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
  /** 正式评审会挑选专家：全体专家评全部参评项目（只检查兼任冲突，不做行业/部门回避校验）。 */
  selectExperts: z.object({
    expertIds: idList('专家'),
    projectIds: idList('项目').optional(),
  }),
  /** 新增专家组：从有专家角色的人员中组成。 */
  createExpertGroup: z.object({
    name: required('专家组名称').max(100, { error: '专家组名称不能超过 100 字' }),
    description: nullableText('说明'),
    memberIds: idList('成员'),
  }),
  /** 维护专家组：改名称、说明、成员或停用/启用。 */
  updateExpertGroup: z.object({
    name: optionalText('专家组名称'),
    description: nullableText('说明'),
    memberIds: idList('成员').optional(),
    isActive: z.boolean({ error: 'isActive 必须为布尔值' }).optional(),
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
