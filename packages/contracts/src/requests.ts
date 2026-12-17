// /api/v1 請求的 zod 結構：後端在入口檢查，前端可直接拿 z.infer 當請求型別。
// 只檢查「形狀」（型別、必填、列舉、長度）；跨資料的業務規則（評分體系、階段順序、
// 專家迴避等）仍由 domain / rubric-core 負責，這裡不重複。
import { z } from 'zod';
import type { MaterialRef } from '../../domain/src/skeleton/types.ts';
import type { OrderedStageInput } from '../../domain/src/skeleton/actions.ts';
import type { ReviewKindInput } from '../../domain/src/activities/review/kinds.ts';
import type {
  HybridRubricSchemaDTO,
  HybridSimulationCaseInput,
} from '../../rubric-core/src/hybrid-types.ts';

const trimmed = (label: string) => z.string({ error: `${label}必须为字符串` }).trim();
const required = (label: string) => trimmed(label).min(1, { error: `${label}不能为空` });
const optionalText = (label: string) => z.string({ error: `${label}必须为字符串` }).optional();
const nullableText = (label: string) => z.string({ error: `${label}必须为字符串` }).nullish();
/** 系统里的编号都是 UUID（不限版本）；先在入口挡下格式不对的值，PostgreSQL 的 uuid 列才不会报错。 */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 必填编号。 */
export const uuidId = (label: string) =>
  z
    .string({ error: `${label}编号必须为字符串` })
    .trim()
    .regex(UUID_RE, { error: `${label}编号格式无效` });
/** 可不填的编号：保留 null 与空字符串原有含义（不填、清空），其余必须是 UUID。 */
const optionalId = (label: string) => z.union([z.literal(''), uuidId(label)]).nullish();
const idList = (label: string) => z.array(uuidId(label), { error: `${label}必须为数组` });
/** 截断到 max 个字符的文本（输入本身不得超过 20000 字符）。 */
const clipped = (max: number) =>
  z
    .string({ error: '必须为字符串' })
    .max(20_000, { error: '文本过长' })
    .transform((s) => (s.length > max ? `${s.slice(0, max)}…` : s));

export const PlatformRoleSchema = z.enum(['SYS_ADMIN', 'BIZ_ADMIN', 'USER'], {
  error: '无效的平台角色',
});
export const UserStatusSchema = z.enum(['ACTIVE', 'DISABLED'], { error: '无效的账号状态' });
export const VisibilityScopeSchema = z.enum(['PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED'], {
  error: '无效的可见范围',
});
export const ActivityTypeSchema = z.enum(['REVIEW', 'MONTHLY_AUDIT', 'CHECKPOINT'], {
  error: '无效的活动类型',
});
export const TaskTypeSchema = z.enum(['REVIEW'], { error: '无效的任务类型' });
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

/** 模型端點只允許 http(s) 與內建 mock://，避免被拿去打 file:// 之類的內部位址。 */
const modelBaseUrl = required('接口地址').refine((v) => /^(https?|mock):\/\//i.test(v), {
  error: '接口地址必须以 http://、https:// 或 mock:// 开头',
});

/** 由 domain 層逐項檢查的物件（材料、階段、評分體系等），入口只確認它是物件。 */
const looseObject = (label: string) => z.looseObject({}, { error: `${label}必须为对象` });
/** 同上，但交給 domain 時標成它預期的型別；欄位內容仍由 domain 驗證器檢查。 */
// 运行时只查「是对象」，细节交给 domain 校验；类型上输入与输出都记为 T，
// 这样前端按 Body<K> 送 DTO（接口类型，没有索引签名）也能通过 tsc。
const domainChecked = <T>(label: string) =>
  looseObject(label).transform((v) => v as unknown as T) as unknown as z.ZodType<T, T>;
/** 前端可能送 null 表示「未填」，domain DTO 只認 undefined，這裡統一轉換。 */
const nullToUndefined = <T extends z.ZodType>(schema: T) =>
  schema.nullish().transform((v) => (v ?? undefined) as Exclude<z.output<T>, null> | undefined);

export const RetryPolicyInputSchema = z.looseObject(
  {
    allowRetry: z.boolean({ error: 'retryPolicy.allowRetry 必须为布尔值' }),
    maxAttempts: z.number().int().min(1).max(20).nullish(),
    attemptScoreCaps: z.array(z.number().positive()).optional(),
  },
  { error: 'retryPolicy 必须为对象' },
);

/** 一个评估项的专家评分（计分项填 score，通过项填 passed，意见项只有 comment） */
export const ItemScoreSchema = z.object({
  itemId: required('评估项 itemId'),
  score: nullToUndefined(z.number({ error: '得分必须为数字' }).finite()),
  passed: nullToUndefined(z.boolean({ error: '通过与否必须为真假值' })),
  comment: z.string({ error: '说明必须为字符串' }).optional().default(''),
});

export const Req = {
  // ---- 認證 ----
  login: z.object({
    username: required('账号'),
    password: z.string({ error: '请输入账号和密码' }).min(1, { error: '请输入账号和密码' }),
  }),
  changePassword: z.object({
    oldPassword: z.string({ error: '请输入原密码' }),
    newPassword: z
      .string({ error: '新密码长度至少 8 位' })
      .min(8, { error: '新密码长度至少 8 位' }),
  }),

  // ---- 系統管理 ----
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
    platformRole: PlatformRoleSchema.optional(),
    isExpert: z.boolean().optional(),
    initPassword: z.string({ error: '初始密码至少 8 位' }).min(8, { error: '初始密码至少 8 位' }),
  }),
  updateUser: z.object({
    displayName: required('姓名').optional(),
    deptCode: required('部门').optional(),
    industryCode: required('行业').optional(),
    jobGrade: nullableText('职级'),
    platformRole: PlatformRoleSchema.optional(),
    status: UserStatusSchema.optional(),
    isExpert: z.boolean().optional(),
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

  // ---- 專案與活動 ----
  createProject: z.object({
    projectCode: optionalText('项目编号'),
    name: optionalText('项目名称'),
    deptCode: optionalText('部门'),
    industryCode: optionalText('行业'),
    ownerId: optionalId('负责人'),
    currentStageCode: nullableText('当前阶段'),
    visibilityScope: VisibilityScopeSchema.optional(),
    memberIds: idList('成员').optional(),
    description: nullableText('项目描述'),
    batchId: optionalId('项目批次'),
  }),
  updateProject: z.object({
    currentStageCode: nullableText('当前阶段'),
    visibilityScope: VisibilityScopeSchema.optional(),
    name: optionalText('项目名称'),
    description: nullableText('项目描述'),
    /** null 表示移出批次；不传表示不变。 */
    batchId: optionalId('项目批次'),
  }),
  setProjectMembers: z.object({
    members: z.array(
      z.looseObject({
        userId: uuidId('成员'),
        role: z.enum(['OWNER', 'MEMBER'], { error: '成员角色必须为 OWNER 或 MEMBER' }).optional(),
      }),
      { error: 'members 必须为数组' },
    ),
  }),
  createActivity: z.object({
    title: optionalText('活动标题'),
    stageCode: optionalText('所属阶段'),
    activityType: ActivityTypeSchema.optional(),
    dependsOnActivityId: optionalId('前置活动'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
    sortOrder: z.number().int().optional(),
    description: nullableText('活动描述'),
  }),
  updateActivity: z.object({
    title: optionalText('活动标题'),
    stageCode: optionalText('所属阶段'),
    dependsOnActivityId: optionalId('前置活动'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
    sortOrder: z.number().int().optional(),
    rubricId: optionalId('评分模型'),
    retryPolicy: RetryPolicyInputSchema.optional(),
    description: nullableText('活动描述'),
  }),
  /** 评审专家来自任务分派；仍收下 expertUserIds 只为明确拒绝旧客户端。 */
  createExecution: z.object({
    expertUserIds: idList('专家名单').optional(),
    materialsSnapshot: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materialsSnapshot 必须为数组' })
      .optional(),
    rubricId: optionalId('评分模型'),
    rubricSnapshot: domainChecked<HybridRubricSchemaDTO>('评分模型快照').optional(),
    scoreCap: z.number().finite().positive().nullish(),
    sopSnapshot: nullableText('SOP 快照'),
    startImmediately: z.boolean().optional(),
  }),
  updateExecution: z.object({
    expertUserIds: idList('专家名单').optional(),
    materialsSnapshot: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materialsSnapshot 必须为数组' })
      .optional(),
    rubricId: optionalId('评分模型'),
    rubricSnapshot: domainChecked<HybridRubricSchemaDTO>('评分模型快照').optional(),
    scoreCap: z.number().finite().positive().nullish(),
    sopSnapshot: nullableText('SOP 快照'),
  }),
  /** 专家评分 ExpertScoreDTO，只含主观项；值域、必填等按评分模型由 rubric-core 校验 */
  submission: z.object({
    items: z.array(ItemScoreSchema, { error: 'items 必须为数组' }),
    overallComment: optionalText('总体评语'),
  }),
  /**
   * 客观数据录入（ObjectiveValuesDTO），按评估项整条覆盖。
   * 这里只校验类型；个数范围、「/」规则与公式求值由领域层校验，并逐项指出错误。
   */
  objectiveValues: z.object({
    values: z.array(
      z.object({
        itemId: required('评估项'),
        notApplicable: z.boolean({ error: '「/」标记必须为布尔值' }).optional(),
        target: z.number({ error: '应完成必须为数字' }).nullish(),
        actual: z.number({ error: '已完成必须为数字' }).nullish(),
        comment: optionalText('说明'),
      }),
      { error: 'values 必须为数组' },
    ),
  }),
  reason: z.object({
    reason: optionalText('原因'),
  }),
  replaceExpert: z.object({
    newUserId: uuidId('替换专家'),
    reason: optionalText('原因'),
  }),
  completeExecution: z.object({
    summaryComment: nullableText('结论评语'),
  }),

  // ---- 階段與評分體系 ----
  replaceStages: z.object({
    stages: z.array(domainChecked<OrderedStageInput>('阶段'), { error: 'stages 必须为数组' }),
  }),

  // ---- 項目批次與評審種類 ----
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
  // ---- 跨項目評審 ----
  /**
   * 新建评审：阶段取自种类；每个项目生成一个评审项。派生自往次评审（带出其已完成的版本）
   * 与选用一个完成版本二选一，都不传即不带评分模型（稍后导入）；评审种类不再带默认值。
   */
  createReview: z.object({
    title: required('评审标题'),
    kindCode: required('评审种类'),
    derivedFromReviewId: optionalId('派生来源评审'),
    rubricId: optionalId('评分模型'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
    projectIds: idList('项目').optional(),
  }),
  /** 修改评审：改选评分模型仅在评审尚未开评且持修改锁时可做（再评规则在评分模型里改）。 */
  updateReview: z.object({
    title: optionalText('评审标题'),
    rubricId: optionalId('评分模型'),
    materials: z
      .array(domainChecked<MaterialRef>('材料'), { error: 'materials 必须为数组' })
      .optional(),
  }),
  /** 设置评审包含的项目（整表）：新增的项目生成评审项，移出的项目删除尚未开评的评审项。 */
  setReviewProjects: z.object({
    projectIds: idList('项目'),
  }),
  /** 废弃筹备中的评审（删除），须填原因。 */
  discardReview: z.object({
    reason: required('废弃原因'),
  }),
  // ---- 任務與分派 ----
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
  replaceReviewKinds: z.object({
    kinds: z.array(domainChecked<ReviewKindInput>('评审种类'), { error: 'kinds 必须为数组' }),
  }),
  /**
   * 修改评审的评分模型。首次修改复制所选的完成版本为下一个版本号（编辑中），
   * 之后原地修改；公式允许有错误，错误随响应返回。须持修改锁，不再带修订号。
   */
  updateReviewRubric: z.object({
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
  /** 生成一次看板 AI 分析。范围为整体视图（当前筛选）或单个项目。 */
  dashboardAnalysisRun: z.object({
    scope: z.discriminatedUnion(
      'type',
      [
        z.object({
          type: z.literal('OVERVIEW'),
          batchId: optionalId('批次'),
          stageCode: nullableText('研发阶段'),
          reviewId: optionalId('评审'),
        }),
        z.object({ type: z.literal('PROJECT'), projectId: uuidId('项目') }),
      ],
      { error: '分析范围必须为 OVERVIEW（整体）或 PROJECT（单项目）' },
    ),
  }),

  // ---- 前端錯誤回報 ----
  /**
   * 前端未捕获的错误。文本过长时截断而不是拒绝，避免丢掉回报；
   * 单个字段上限 20000 字符，防止超大请求体。
   */
  clientError: z.object({
    kind: z.enum(['render', 'error', 'unhandledrejection'], { error: '错误类型无效' }),
    message: clipped(500),
    stack: clipped(4000).optional(),
    componentStack: clipped(4000).optional(),
    /** 出错时的页面路径（不含查询参数）。 */
    path: clipped(300).optional(),
    /** 若错误来自某次接口请求：那次请求的追踪号与错误码。 */
    apiTraceId: clipped(64).optional(),
    apiCode: clipped(64).optional(),
  }),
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
  listUsers: z.object({
    keyword: queryText,
    deptCode: queryText,
    industryCode: queryText,
    platformRole: queryText,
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
  listProjects: z.object({
    /** 按项目状态筛选：阶段编码（该阶段评审通过后的状态），或 NONE 表示未开始。 */
    progress: queryText,
    keyword: queryText,
    industryCode: queryText,
    batchId: queryId('项目批次'),
  }),
  listReviews: z.object({
    stageCode: queryText,
    kindCode: queryText,
    status: queryText,
    batchId: queryId('项目批次'),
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
    batchId: queryId('项目批次'),
    stageCode: queryText,
    reviewId: queryId('评审'),
  }),
  /** 某个范围已保存的 AI 分析（整体视图带筛选，单项目带 projectId）。 */
  dashboardAnalyses: z.object({
    scope: z.enum(['OVERVIEW', 'PROJECT'], { error: '分析范围必须为 OVERVIEW 或 PROJECT' }),
    batchId: queryId('项目批次'),
    stageCode: queryText,
    reviewId: queryId('评审'),
    projectId: queryId('项目'),
  }),
  notifications: z.object({ isRead: queryBool, page: queryPage, pageSize: queryPageSize(20) }),
  listRubrics: z.object({
    keyword: queryText,
    page: queryPage,
    pageSize: queryPageSize(50),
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
  batchId: { label: '项目批次', schema: uuidId('项目批次') },
  taskId: { label: '任务', schema: uuidId('任务') },
  analysisId: { label: '分析记录', schema: uuidId('分析记录') },
} as const;

/** 路径上的编码（不是编号）。 */
export const PathText = {
  dictType: required('字典类型').max(64, { error: '字典类型过长' }),
  configKey: required('配置键').max(128, { error: '配置键过长' }),
} as const;

// ---- 上傳表單欄位 ----
export const UploadFields = {
  /** 评审内导入 Excel 评分表，新建评分模型 v1 并由该评审选用 */
  importReviewRubricExcel: z.object({
    name: z.string().optional(),
  }),
} as const;

export type RequestBody<K extends keyof typeof Req> = z.input<(typeof Req)[K]>;
