/**
 * 请求体·项目集的任务树与完成情况（routes-project-tasks.ts，前端 project-tasks.ts）。
 */
import { z } from 'zod';
import {
  MaterialRoleSchema,
  idList,
  nullableText,
  optionalId,
  optionalText,
  required,
} from './fields.ts';

const metaTaskFields = {
  name: optionalText('元任务名称'),
  phase: z.enum(['PREPARE', 'EXECUTE', 'CONFIRM'], { error: '段须为准备、实施或确认' }).nullish(),
  sortOrder: z.number({ error: '次序必须为数字' }).int().optional(),
  actor: z
    .enum(['BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT', 'SYSTEM'], { error: '执行人员取值不正确' })
    .optional(),
  provides: z.array(z.string({ error: '提供的资料必须为字符串' })).optional(),
  completionMode: z
    .enum(['PROVIDED', 'CONFIRMED', 'SYSTEM'], { error: '完成方式取值不正确' })
    .optional(),
  notifyRoles: z
    .array(z.enum(['BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT'], { error: '通知对象取值不正确' }))
    .optional(),
  notifyAt: z.enum(['START', 'DONE'], { error: '通知时机取值不正确' }).nullish(),
  notifyMemberScope: z.enum(['OWNER', 'ALL'], { error: '通知范围取值不正确' }).optional(),
  notifyAdminIds: idList('通知的业务管理员').optional(),
  note: nullableText('说明'),
  materialRole: MaterialRoleSchema,
  isRequired: z.boolean({ error: '必要性必须为是或否' }).optional(),
};

/** 材料清单的一项 */
const materialListEntry = z.object({
  materialKindCode: required('材料'),
  submitter: z.enum(['BIZ_ADMIN', 'PROJECT_MEMBER'], { error: '提交方须为业务管理员或项目人员' }),
  required: z.boolean({ error: '必需必须为是或否' }),
  note: nullableText('说明'),
});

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
  addMetaTask: z.object({
    /** 从元任务模板复制；不填即临时写一项 */
    templateCode: optionalText('元任务模板'),
    ...metaTaskFields,
  }),
  updateMetaTask: z.object(metaTaskFields),
  completeMetaTask: z.object({
    /** 项目人员的元任务按项目完成 */
    projectId: optionalId('项目'),
    note: nullableText('说明'),
  }),
  undoMetaTask: z.object({
    projectId: optionalId('项目'),
    reason: required('撤回原因'),
  }),
  undoTaskItem: z.object({
    reason: required('撤回原因'),
  }),
  removeProjectFromTask: z.object({
    reason: required('移出原因'),
  }),
  /** 整体保存材料清单的条目，按给出的次序 */
  updateMaterialList: z.object({
    entries: z.array(materialListEntry, { error: '清单条目必须为数组' }),
  }),
} as const;
