// /api/v1 請求的 zod 結構：後端在入口檢查，前端可直接拿 z.infer 當請求型別。
// 只檢查「形狀」（型別、必填、列舉、長度）；跨資料的業務規則（評分體系、階段順序、
// 專家迴避等）仍由 domain / rubric-core 負責，這裡不重複。
import { z } from 'zod';
import { authRequests } from './requests/auth.ts';
import { adminRequests } from './requests/admin.ts';
import { projectRequests } from './requests/projects.ts';
import { catalogRequests } from './requests/catalog.ts';
import { templateRequests } from './requests/templates.ts';
import { reviewRequests } from './requests/reviews.ts';
import { taskRequests } from './requests/tasks.ts';
import { projectTaskRequests } from './requests/project-tasks.ts';
import { checkRequests } from './requests/checks.ts';
import { capabilityRequests } from './requests/capabilities.ts';
import { dashboardRequests } from './requests/dashboard.ts';
import { clientErrorRequests } from './requests/client-errors.ts';
import {
  AccountKindSchema,
  PersonRoleSchema,
  required,
  UUID_RE,
  uuidId,
} from './requests/fields.ts';
import { LONG_JOB_KINDS } from '../../domain/src/ports/long-jobs.ts';

// 原先就对外导出的字段与结构，位置移到 requests/fields.ts，导出名不变
export {
  UUID_RE,
  uuidId,
  AccountKindSchema,
  PersonRoleSchema,
  UserStatusSchema,
  VisibilityScopeSchema,
  ActivityTypeSchema,
  TaskTypeSchema,
  ItemScoreSchema,
} from './requests/fields.ts';

/** 全部请求体，按分区合并；各分区的键不得重名（tests/requests.test.ts 检查），否则后面的会悄悄覆盖前面的。 */
export const Req = {
  ...authRequests,
  ...adminRequests,
  ...projectRequests,
  ...catalogRequests,
  ...templateRequests,
  ...reviewRequests,
  ...taskRequests,
  ...projectTaskRequests,
  ...checkRequests,
  ...capabilityRequests,
  ...dashboardRequests,
  ...clientErrorRequests,
} as const;

// ---- 查詢參數（一律是字串，這裡轉成實際型別）----
const queryText = z
  .string()
  .optional()
  .transform((v) => (v ?? '').trim());
/** 查询里的编号筛选：不填为空字符串，填了必须是 UUID。 */
const queryId = (label: string) =>
  queryText.refine((v) => v === '' || UUID_RE.test(v), { error: `${label}编号格式无效` });
const queryBool = z
  .enum(['true', 'false'], { error: '布尔参数只能是 true 或 false' })
  .optional()
  .transform((v) => (v === undefined ? undefined : v === 'true'));
const queryPage = z.coerce
  .number({ error: 'page 必须为数字' })
  .int()
  .optional()
  .transform((v) => Math.max(1, v ?? 1));
const queryPageSize = (fallback: number) =>
  z.coerce
    .number({ error: 'pageSize 必须为数字' })
    .int()
    .optional()
    .transform((v) => Math.min(100, Math.max(1, v ?? fallback)));

export const Query = {
  includeInactive: z.object({ includeInactive: queryBool }),
  listChecks: z.object({
    projectSetId: queryId('项目集'),
    checkKind: queryText,
  }),
  listDelivery: z.object({
    projectSetId: queryId('项目集'),
  }),
  listCapabilities: z.object({
    capabilityType: queryText,
    projectSetId: queryId('项目集'),
    sourceProjectId: queryId('项目'),
    availability: queryText,
    keyword: queryText,
  }),
  listAchievements: z.object({
    achievementType: queryText,
    status: queryText,
    projectSetId: queryId('项目集'),
    sourceProjectId: queryId('项目'),
    keyword: queryText,
  }),
  listUsers: z.object({
    keyword: queryText,
    deptCode: queryText,
    industryCode: queryText,
    accountKind: AccountKindSchema.optional(),
    role: PersonRoleSchema.optional(),
    isExpert: queryBool,
    status: queryText,
    page: queryPage,
    pageSize: queryPageSize(20),
  }),
  listExperts: z.object({
    includeNonExperts: queryBool,
    industryCode: queryText,
    keyword: queryText,
  }),
  auditLogs: z.object({
    action: queryText,
    targetType: queryText,
    targetId: queryText,
    page: queryPage,
    pageSize: queryPageSize(20),
  }),
  auditFeed: z.object({
    scope: z.enum(['global', 'project_set', 'project']).optional(),
    projectSetId: queryId('项目集'),
    projectId: queryId('项目'),
    tier: z.enum(['MILESTONE', 'OPERATION', 'GOVERNANCE']).optional(),
    cursor: z.coerce.number().int().positive().optional(),
    pageSize: queryPageSize(30),
  }),
  listProjects: z.object({
    /** 按项目进展筛选：环节编码（进行中且处于该环节），或结局编码 DELIVERED / NOT_INITIATED / TERMINATED。 */
    progress: queryText,
    keyword: queryText,
    industryCode: queryText,
    projectSetId: queryId('项目集'),
  }),
  listReviews: z.object({
    stageCode: queryText,
    kindCode: queryText,
    status: queryText,
    projectSetId: queryId('项目集'),
  }),
  listTasks: z.object({
    taskType: queryText,
    status: queryText,
    sourceType: queryText,
    sourceId: queryId('任务来源'),
    assigneeId: queryId('承办人'),
    mine: queryBool,
  }),
  /** 结果看板整体视图的筛选；条件之间为“与”。 */
  dashboardOverview: z.object({
    projectSetId: queryId('项目集'),
    stageCode: queryText,
    reviewId: queryId('评审'),
  }),
  /** 某个范围已保存的 AI 分析（整体视图带筛选，单项目带 projectId）。 */
  dashboardAnalyses: z.object({
    scope: z.enum(['OVERVIEW', 'PROJECT'], { error: '分析范围必须为 OVERVIEW 或 PROJECT' }),
    projectSetId: queryId('项目集'),
    stageCode: queryText,
    reviewId: queryId('评审'),
    projectId: queryId('项目'),
  }),
  /** 找回自己最近一次长任务：种类 + 对象（评审编号、看板范围键或 DATABASE） */
  latestJob: z.object({
    kind: z.enum(LONG_JOB_KINDS, { error: '任务种类无效' }),
    targetId: z
      .string({ error: '缺少任务对象' })
      .trim()
      .min(1, { error: '缺少任务对象' })
      .max(255, { error: '任务对象过长' }),
  }),
  notifications: z.object({ isRead: queryBool, page: queryPage, pageSize: queryPageSize(20) }),
  listRubrics: z.object({
    keyword: queryText,
    page: queryPage,
    pageSize: queryPageSize(50),
  }),
  /** 可选用的基线；给出评审种类时同种类的评审基线排在前面 */
  listSelectableBaselines: z.object({
    kindCode: queryText,
  }),
  /** 全局快速定位检索 */
  quickSearch: z.object({
    q: queryText,
  }),
} as const;

// ---- 路徑參數 ----
/** 路径上的编号：名称对应路由里的 :参数，label 用于“××不存在”。 */
export const PathId = {
  userId: { label: '用户', schema: uuidId('用户') },
  modelId: { label: '模型', schema: uuidId('模型') },
  projectId: { label: '项目', schema: uuidId('项目') },
  activityId: { label: '活动', schema: uuidId('活动') },
  execId: { label: '评审执行记录', schema: uuidId('评审执行记录') },
  subId: { label: '提交记录', schema: uuidId('提交记录') },
  id: { label: '通知', schema: uuidId('通知') },
  reviewId: { label: '评审', schema: uuidId('评审') },
  rubricId: { label: '评分模型', schema: uuidId('评分模型') },
  baselineId: { label: '评分模型基线', schema: uuidId('评分模型基线') },
  projectSetId: { label: '项目集', schema: uuidId('项目集') },
  reviewModelId: { label: '评审模型', schema: uuidId('评审模型') },
  groupId: { label: '专家组', schema: uuidId('专家组') },
  taskId: { label: '任务', schema: uuidId('任务') },
  metaTaskId: { label: '元任务', schema: uuidId('元任务') },
  analysisId: { label: '分析记录', schema: uuidId('分析记录') },
  jobId: { label: '任务', schema: uuidId('任务') },
  materialId: { label: '资料', schema: uuidId('资料') },
  itemId: { label: '评价项', schema: uuidId('评价项') },
  roundId: { label: '检查轮次', schema: uuidId('检查轮次') },
  recordId: { label: '检查记录', schema: uuidId('检查记录') },
  listId: { label: '能力清单', schema: uuidId('能力清单') },
  entryId: { label: '拟入库条目', schema: uuidId('拟入库条目') },
  capabilityId: { label: '能力', schema: uuidId('能力') },
  relationId: { label: '能力关系', schema: uuidId('能力关系') },
  achievementId: { label: '成果', schema: uuidId('成果') },
} as const;

/** 路径上的编码（不是编号）。 */
export const PathText = {
  dictType: required('字典类型').max(64, { error: '字典类型过长' }),
  configKey: required('配置键').max(128, { error: '配置键过长' }),
  templateCode: required('任务模板编码').max(32, { error: '任务模板编码过长' }),
  metaTaskCode: required('元任务编码').max(40, { error: '元任务编码过长' }),
  taskKind: required('任务种类').max(24, { error: '任务种类过长' }),
  materialKindCode: required('材料编码').max(40, { error: '材料编码过长' }),
  materialSetCode: required('材料集编码').max(40, { error: '材料集编码过长' }),
} as const;

// ---- 上傳表單欄位 ----
export const UploadFields = {
  /** 导入 Excel 评分表（评审内或评分模型页），新建评分模型与初始基线 */
  importReviewRubricExcel: z.object({
    name: z.string().optional(),
  }),
  /** 提供资料：新增一份，或给出 seriesId 更新某一份；文件随表单上传，链接写在 url */
  provideMaterial: z.object({
    materialKindCode: z.string().max(40, { error: '材料编码过长' }).optional(),
    form: z.enum(['FILE', 'LINK'], { error: '资料形式须为文件或链接' }),
    title: z.string().max(200, { error: '资料名称过长' }).optional(),
    url: z.string().max(2000, { error: '链接过长' }).optional(),
    note: z.string().max(1000, { error: '说明过长' }).optional(),
    seriesId: z.uuid({ error: '要更新的资料编号格式不对' }).optional(),
  }),
} as const;

export type RequestBody<K extends keyof typeof Req> = z.input<(typeof Req)[K]>;
