/**
 * 请求体·系统管理：字典、人员与账号、管理账号、专家标记、系统配置、AI 模型（routes-auth-admin.ts，前端 admin.ts / experts.ts）。
 */
import { z } from 'zod';
import { nullableText, required, UserStatusSchema, uuidId } from './fields.ts';

/** 模型端點只允許 http(s) 與內建 mock://，避免被拿去打 file:// 之類的內部位址。 */
const modelBaseUrl = required('接口地址').refine((v) => /^(https?|mock):\/\//i.test(v), {
  error: '接口地址必须以 http://、https:// 或 mock:// 开头',
});

export const adminRequests = {
  upsertDict: z.object({
    dictType: required('字典类型'),
    dictCode: required('字典编码'),
    dictLabel: required('字典名称'),
    sortOrder: z.number().int().optional(),
    extra: z.record(z.string(), z.unknown()).nullish(),
    isActive: z.boolean().optional(),
  }),
  createUser: z.object({
    username: required('账号'),
    displayName: required('姓名'),
    empNo: nullableText('工号'),
    deptCode: required('部门'),
    industryCode: required('行业'),
    jobGrade: nullableText('职级'),
    isLeader: z.boolean().optional(),
    isExpert: z.boolean().optional(),
    initPassword: z.string({ error: '初始密码至少 8 位' }).min(8, { error: '初始密码至少 8 位' }),
  }),
  /** 人员的信息与领导、专家角色（业务管理员）；业务管理员角色由系统管理员授权，账号状态另有接口 */
  updateUser: z.object({
    displayName: required('姓名').optional(),
    deptCode: required('部门').optional(),
    industryCode: required('行业').optional(),
    jobGrade: nullableText('职级'),
    isLeader: z.boolean().optional(),
    isExpert: z.boolean().optional(),
  }),
  setUserStatus: z.object({
    status: UserStatusSchema,
  }),
  setBizAdmin: z.object({
    granted: z.boolean({ error: '缺少布尔字段 granted' }),
  }),
  createAdminAccount: z.object({
    username: required('登录名'),
    displayName: required('名称'),
    initPassword: z.string({ error: '初始密码至少 8 位' }).min(8, { error: '初始密码至少 8 位' }),
  }),
  updateAdminAccount: z.object({
    displayName: required('名称'),
  }),
  resetPassword: z.object({
    newPassword: z
      .string({ error: '重置密码长度至少 8 位' })
      .min(8, { error: '重置密码长度至少 8 位' }),
  }),
  setExpert: z.object({
    isExpert: z.boolean({ error: '缺少布尔字段 isExpert' }),
  }),
  setConfig: z.object({
    value: z.unknown().refine((v) => v !== undefined, { error: '缺少配置值 value' }),
  }),
  createModel: z.object({
    displayName: required('显示名称'),
    baseUrl: modelBaseUrl,
    apiKey: required('API Key'),
    modelName: required('模型标识'),
    defaultParams: z.record(z.string(), z.unknown()).nullish(),
    timeoutMs: z.number().int().min(1000).max(600_000).optional(),
  }),
  updateModel: z.object({
    displayName: required('显示名称').optional(),
    baseUrl: modelBaseUrl.optional(),
    apiKey: z.string().optional(),
    modelName: required('模型标识').optional(),
    defaultParams: z.record(z.string(), z.unknown()).nullish(),
    timeoutMs: z.number().int().min(1000).max(600_000).optional(),
    isActive: z.boolean().optional(),
  }),
  testModel: z.object({
    baseUrl: modelBaseUrl.optional(),
    apiKey: z.string().optional(),
    modelName: z.string().optional(),
  }),
  /** 全部模型 id，依新的優先順序排列：第 1 個成為主模型。 */
  reorderModels: z.object({
    orderedIds: z
      .array(uuidId('模型'), { error: 'orderedIds 必须为数组' })
      .min(1, { error: '至少需要一个模型' })
      .refine((ids) => new Set(ids).size === ids.length, { error: '模型 id 不能重复' }),
  }),
} as const;
