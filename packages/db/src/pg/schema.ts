import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  char,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

// ============================================================
// Domain A: 基础支撑、模型管理与双层权限 (8 tables)
// ============================================================

export const sysUser = pgTable(
  'sys_user',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    username: varchar('username', { length: 64 }).notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    displayName: varchar('display_name', { length: 64 }).notNull(),
    empNo: varchar('emp_no', { length: 32 }),
    deptCode: varchar('dept_code', { length: 64 }).notNull(),
    industryCode: varchar('industry_code', { length: 64 }).notNull(),
    jobGrade: varchar('job_grade', { length: 32 }),
    isExpert: boolean('is_expert').notNull().default(false),
    platformRole: varchar('platform_role', { length: 24 }).notNull().default('USER'),
    status: varchar('status', { length: 16 }).notNull().default('ACTIVE'),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    mustChangePwd: boolean('must_change_pwd').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_sys_user_dept').on(t.deptCode, t.status),
    index('idx_sys_user_expert')
      .on(t.industryCode)
      .where(sql`${t.isExpert} = true AND ${t.status} = 'ACTIVE'`),
  ],
);

export const sysSession = pgTable(
  'sys_session',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => sysUser.id, { onDelete: 'cascade' }),
    tokenHash: char('token_hash', { length: 64 }).notNull().unique(),
    ipAddress: varchar('ip_address', { length: 64 }),
    userAgent: varchar('user_agent', { length: 255 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_sys_session_user_exp')
      .on(t.userId, t.expiresAt)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

export const sysConfig = pgTable('sys_config', {
  configKey: varchar('config_key', { length: 128 }).primaryKey(),
  configValue: jsonb('config_value').notNull(),
  description: varchar('description', { length: 255 }),
  updatedBy: uuid('updated_by').references(() => sysUser.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sysDict = pgTable(
  'sys_dict',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    dictType: varchar('dict_type', { length: 64 }).notNull(),
    dictCode: varchar('dict_code', { length: 64 }).notNull(),
    dictLabel: varchar('dict_label', { length: 128 }).notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    extraJson: jsonb('extra_json').notNull().default({}),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('uq_sys_dict_type_code').on(t.dictType, t.dictCode)],
);

export const sysNotification = pgTable(
  'sys_notification',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => sysUser.id, { onDelete: 'cascade' }),
    category: varchar('category', { length: 32 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    content: text('content'),
    targetUrl: varchar('target_url', { length: 512 }),
    refEntityId: uuid('ref_entity_id'),
    isRead: boolean('is_read').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_notification_inbox').on(t.recipientId, t.isRead, t.createdAt)],
);

export const businessAuditLog = pgTable(
  'business_audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    traceId: varchar('trace_id', { length: 64 }).notNull(),
    actorId: uuid('actor_id').references(() => sysUser.id),
    actorRole: varchar('actor_role', { length: 24 }).notNull(),
    action: varchar('action', { length: 64 }).notNull(),
    targetType: varchar('target_type', { length: 64 }).notNull(),
    targetId: varchar('target_id', { length: 128 }).notNull(),
    reason: text('reason'),
    diffSnapshot: jsonb('diff_snapshot').notNull().default({}),
    clientIp: varchar('client_ip', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_audit_target').on(t.targetType, t.targetId, t.createdAt),
    index('idx_audit_actor_time').on(t.actorId, t.createdAt),
  ],
);

export const aiModelConfig = pgTable('ai_model_config', {
  id: uuid('id').primaryKey().defaultRandom(),
  displayName: varchar('display_name', { length: 128 }).notNull(),
  providerType: varchar('provider_type', { length: 32 }).notNull().default('OPENAI_COMPATIBLE'),
  capabilityType: varchar('capability_type', { length: 24 }).notNull().default('CHAT'),
  /** 越小越先呼叫：1 是主模型，其餘依序備用。 */
  priority: integer('priority').notNull().default(100),
  baseUrl: varchar('base_url', { length: 512 }).notNull(),
  apiKeyEncrypted: text('api_key_encrypted').notNull(),
  apiKeyMask: varchar('api_key_mask', { length: 32 }).notNull(),
  modelName: varchar('model_name', { length: 128 }).notNull(),
  defaultParamsJson: jsonb('default_params_json')
    .notNull()
    .default({ temperature: 0.1, max_tokens: 8192 }),
  timeoutMs: integer('timeout_ms').notNull().default(60000),
  isActive: boolean('is_active').notNull().default(true),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastTestStatus: varchar('last_test_status', { length: 16 }),
  lastTestLatencyMs: integer('last_test_latency_ms'),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => sysUser.id),
  updatedBy: uuid('updated_by').references(() => sysUser.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const aiAgentRoute = pgTable('ai_agent_route', {
  agentType: varchar('agent_type', { length: 64 }).primaryKey(),
  description: varchar('description', { length: 255 }).notNull(),
  primaryModelId: uuid('primary_model_id').references(() => aiModelConfig.id, {
    onDelete: 'set null',
  }),
  fallbackModelId: uuid('fallback_model_id').references(() => aiModelConfig.id, {
    onDelete: 'set null',
  }),
  updatedBy: uuid('updated_by').references(() => sysUser.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ============================================================
// Domain B: 极简业务骨架 (4 tables)
// ============================================================

export const stageDefinition = pgTable(
  'stage_definition',
  {
    stageCode: varchar('stage_code', { length: 32 }).primaryKey(),
    name: varchar('name', { length: 64 }).notNull(),
    sortOrder: smallint('sort_order').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    revision: integer('revision').notNull().default(1),
    projectStatusLabel: varchar('project_status_label', { length: 20 }),
    updatedBy: uuid('updated_by').references(() => sysUser.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_stage_def_order')
      .on(t.sortOrder)
      .where(sql`${t.isActive} = true`),
  ],
);

// v6：项目批次（项目的属性，只用于筛选与分析，不设停用）
export const projectBatch = pgTable('project_batch', {
  id: uuid('id').primaryKey().defaultRandom(),
  batchCode: varchar('batch_code', { length: 32 }).notNull().unique(),
  name: varchar('name', { length: 64 }).notNull(),
  description: text('description'),
  sortOrder: smallint('sort_order').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const project = pgTable(
  'project',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectCode: varchar('project_code', { length: 64 }).notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    deptCode: varchar('dept_code', { length: 64 }).notNull(),
    industryCode: varchar('industry_code', { length: 64 }).notNull(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => sysUser.id),
    currentStageCode: varchar('current_stage_code', { length: 32 }).references(
      () => stageDefinition.stageCode,
    ),
    visibilityScope: varchar('visibility_scope', { length: 24 })
      .notNull()
      .default('PUBLIC_INTERNAL'),
    batchId: uuid('batch_id').references(() => projectBatch.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_project_dept').on(t.deptCode), index('idx_project_batch').on(t.batchId)],
);

export const projectMember = pgTable(
  'project_member',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => sysUser.id, { onDelete: 'restrict' }),
    projectRole: varchar('project_role', { length: 32 }).notNull().default('MEMBER'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_project_member_user').on(t.projectId, t.userId),
    index('idx_project_member_user').on(t.userId),
  ],
);

export const activity = pgTable(
  'activity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    activityType: varchar('activity_type', { length: 24 }).notNull().default('REVIEW'),
    stageCode: varchar('stage_code', { length: 32 })
      .notNull()
      .references(() => stageDefinition.stageCode),
    stageName: varchar('stage_name', { length: 64 }).notNull(),
    stageOrder: smallint('stage_order').notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    description: text('description'),
    sortOrder: integer('sort_order').notNull().default(1),
    dependsOnActivityId: uuid('depends_on_activity_id'),
    materialsJson: jsonb('materials_json').notNull().default([]),
    status: varchar('status', { length: 24 }).notNull().default('PENDING'),
    currentExecutionId: uuid('current_execution_id'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    reviewId: uuid('review_id').references(() => review.id),
  },
  (t) => [
    index('idx_activity_project_stage').on(t.projectId, t.stageOrder, t.sortOrder),
    uniqueIndex('uq_activity_review_project')
      .on(t.reviewId, t.projectId)
      .where(sql`${t.reviewId} IS NOT NULL`),
  ],
);

// ============================================================
// Domain C: 评分模型、分支链表执行与 AI 编译追踪 (7 tables)
// ============================================================

export const rubric = pgTable(
  'rubric',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: varchar('code', { length: 64 }).notNull(),
    name: varchar('name', { length: 128 }).notNull(),
    /** v7.3：同一编码下递增的整数版本号 */
    version: integer('version').notNull().default(1),
    /** v7.3：为空即编辑中；所属评审开评时写入，之后内容不再改变 */
    completedAt: timestamp('completed_at', { withTimezone: true }),
    sourceType: varchar('source_type', { length: 24 }).notNull().default('MANUAL'),
    sourceMetaJson: jsonb('source_meta_json').notNull().default({}),
    schemaJson: jsonb('schema_json').notNull(),
    sopMarkdown: text('sop_markdown').notNull().default(''),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_rubric_code_version').on(t.code, t.version),
    index('idx_rubric_code').on(t.code, t.version),
  ],
);

// v6：评审种类（绑定研发阶段；v7.4 起只用于分类，不再带出默认评分模型与再评规则；只停用不删除）
export const reviewKind = pgTable('review_kind', {
  kindCode: varchar('kind_code', { length: 32 }).primaryKey(),
  name: varchar('name', { length: 64 }).notNull(),
  stageCode: varchar('stage_code', { length: 32 })
    .notNull()
    .references(() => stageDefinition.stageCode),
  allowLateJoin: boolean('allow_late_join').notNull().default(false),
  sortOrder: smallint('sort_order').notNull().default(1),
  isActive: boolean('is_active').notNull().default(true),
  revision: integer('revision').notNull().default(1),
  updatedBy: uuid('updated_by').references(() => sysUser.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const review = pgTable(
  'review',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reviewCode: varchar('review_code', { length: 32 }).notNull().unique(),
    title: varchar('title', { length: 128 }).notNull(),
    kindCode: varchar('kind_code', { length: 32 })
      .notNull()
      .references(() => reviewKind.kindCode),
    stageCode: varchar('stage_code', { length: 32 })
      .notNull()
      .references(() => stageDefinition.stageCode),
    rubricId: uuid('rubric_id').references(() => rubric.id),
    /** v7.3：所选版本由本评审导入或修改产生，可原地修改 */
    rubricOwned: boolean('rubric_owned').notNull().default(false),
    rubricConfirmedBy: uuid('rubric_confirmed_by').references(() => sysUser.id),
    rubricConfirmedAt: timestamp('rubric_confirmed_at', { withTimezone: true }),
    /** v7.4：派生自哪次评审（外键 ON DELETE SET NULL，见迁移 0011） */
    derivedFromReviewId: uuid('derived_from_review_id'),
    /** v7.4：评分模型修改锁（业务锁）：持有人与到期时间，到期即视为无锁 */
    rubricLockUserId: uuid('rubric_lock_user_id').references(() => sysUser.id),
    rubricLockExpiresAt: timestamp('rubric_lock_expires_at', { withTimezone: true }),
    materialsJson: jsonb('materials_json').notNull().default([]),
    status: varchar('status', { length: 16 }).notNull().default('PLANNING'),
    dispatchParamsJson: jsonb('dispatch_params_json'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_review_kind_status').on(t.kindCode, t.status),
    index('idx_review_rubric').on(t.rubricId),
  ],
);

// v7.4：评审编号计数（按年份原子递增；编号不复用）
export const reviewCodeSeq = pgTable('review_code_seq', {
  year: integer('year').primaryKey(),
  lastSeq: integer('last_seq').notNull(),
});

// v6：通用任务（一位承办人 + 若干项目），评审项的参与专家取自包含该项目的任务
export const task = pgTable(
  'task',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskType: varchar('task_type', { length: 16 }).notNull(),
    title: varchar('title', { length: 128 }).notNull(),
    assigneeId: uuid('assignee_id')
      .notNull()
      .references(() => sysUser.id, { onDelete: 'restrict' }),
    assigneeRole: varchar('assignee_role', { length: 16 }).notNull().default('EXPERT'),
    sourceType: varchar('source_type', { length: 16 }).notNull(),
    sourceId: uuid('source_id').notNull(),
    status: varchar('status', { length: 16 }).notNull().default('OPEN'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_task_source').on(t.sourceType, t.sourceId),
    index('idx_task_owner').on(t.assigneeId, t.status),
  ],
);

export const taskProject = pgTable(
  'task_project',
  {
    taskId: uuid('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.projectId] }),
    index('idx_task_project_project').on(t.projectId),
  ],
);

// v6 第 6 步：看板 AI 分析存档（只追加；成功生成的分析才保存）
export const dashboardAnalysis = pgTable(
  'dashboard_analysis',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    scopeType: varchar('scope_type', { length: 16 }).notNull(),
    scopeKey: varchar('scope_key', { length: 255 }).notNull(),
    scopeJson: jsonb('scope_json').notNull(),
    dataFingerprint: varchar('data_fingerprint', { length: 64 }).notNull(),
    inputSnapshotJson: jsonb('input_snapshot_json').notNull().default({}),
    outputJson: jsonb('output_json').notNull(),
    modelName: varchar('model_name', { length: 128 }).notNull(),
    traceRecordId: uuid('trace_record_id').references(() => agentRunTrace.id, {
      onDelete: 'set null',
    }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_dashboard_analysis_scope').on(t.scopeKey, t.createdAt)],
);

export const reviewActivitySpec = pgTable('review_activity_spec', {
  activityId: uuid('activity_id')
    .primaryKey()
    .references(() => activity.id, { onDelete: 'cascade' }),
  rubricId: uuid('rubric_id').references(() => rubric.id),
  allowRetry: boolean('allow_retry').notNull().default(true),
  maxAttempts: integer('max_attempts'),
  retryScoreCapsJson: jsonb('retry_score_caps_json').notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const reviewExecution = pgTable(
  'review_execution',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    activityId: uuid('activity_id')
      .notNull()
      .references(() => activity.id, { onDelete: 'restrict' }),
    parentExecutionId: uuid('parent_execution_id'),
    depth: integer('depth').notNull(),
    sequenceNo: integer('sequence_no').notNull(),
    lifecycleStatus: varchar('lifecycle_status', { length: 16 }).notNull().default('PREPARING'),
    outcome: varchar('outcome', { length: 24 }),
    isRevoked: boolean('is_revoked').notNull().default(false),
    revokeReason: text('revoke_reason'),
    revokedBy: uuid('revoked_by').references(() => sysUser.id),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    rubricId: uuid('rubric_id').references(() => rubric.id),
    rubricSnapshotJson: jsonb('rubric_snapshot_json').notNull(),
    sopSnapshot: text('sop_snapshot').notNull().default(''),
    materialsSnapshotJson: jsonb('materials_snapshot_json').notNull().default([]),
    scoreCap: numeric('score_cap', { precision: 6, scale: 2, mode: 'number' }),
    submittedExpertCount: integer('submitted_expert_count'),
    totalScore: numeric('total_score', { precision: 6, scale: 2, mode: 'number' }),
    finalScore: numeric('final_score', { precision: 6, scale: 2, mode: 'number' }),
    isCapped: boolean('is_capped'),
    overallScoreJson: jsonb('overall_score_json'),
    summaryComment: text('summary_comment'),
    completedBy: uuid('completed_by').references(() => sysUser.id),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_exec_active_root')
      .on(t.activityId)
      .where(sql`${t.parentExecutionId} IS NULL AND ${t.isRevoked} = false`),
    uniqueIndex('uq_exec_active_child')
      .on(t.activityId, t.parentExecutionId)
      .where(sql`${t.parentExecutionId} IS NOT NULL AND ${t.isRevoked} = false`),
    uniqueIndex('uq_exec_in_flight')
      .on(t.activityId)
      .where(sql`${t.lifecycleStatus} IN ('PREPARING', 'SCORING')`),
    index('idx_exec_activity').on(t.activityId, t.sequenceNo, t.depth, t.createdAt),
  ],
);

export const reviewExecutionExpert = pgTable(
  'review_execution_expert',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    executionId: uuid('execution_id')
      .notNull()
      .references(() => reviewExecution.id, { onDelete: 'restrict' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => sysUser.id, { onDelete: 'restrict' }),
    assignMode: varchar('assign_mode', { length: 16 }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('ASSIGNED'),
    replacedByUserId: uuid('replaced_by_user_id').references(() => sysUser.id),
    replaceReason: text('replace_reason'),
    assignedBy: uuid('assigned_by')
      .notNull()
      .references(() => sysUser.id),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_exec_expert_user').on(t.executionId, t.userId),
    index('idx_exec_expert_user').on(t.userId, t.status),
  ],
);

// v7：专家评分（提交时写入，出分前重新提交覆盖）
export const reviewSubmission = pgTable(
  'review_submission',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    executionId: uuid('execution_id')
      .notNull()
      .references(() => reviewExecution.id, { onDelete: 'restrict' }),
    expertId: uuid('expert_id')
      .notNull()
      .references(() => sysUser.id),
    scoreJson: jsonb('score_json').notNull(),
    overallComment: text('overall_comment').notNull().default(''),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('uq_exec_submission_expert').on(t.executionId, t.expertId)],
);

// v7.2：客观数据录入（每个执行节点每个客观项一条：应完成、已完成或「/」；已录完时算出结果并存下）
export const reviewExecutionObjective = pgTable(
  'review_execution_objective',
  {
    executionId: uuid('execution_id')
      .notNull()
      .references(() => reviewExecution.id, { onDelete: 'cascade' }),
    itemId: varchar('item_id', { length: 64 }).notNull(),
    notApplicable: boolean('not_applicable').notNull().default(false),
    targetCount: integer('target_count'),
    actualCount: integer('actual_count'),
    resultScore: numeric('result_score', { precision: 6, scale: 2, mode: 'number' }),
    resultPassed: boolean('result_passed'),
    comment: text('comment').notNull().default(''),
    enteredBy: uuid('entered_by')
      .notNull()
      .references(() => sysUser.id),
    enteredAt: timestamp('entered_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.executionId, t.itemId] })],
);

export const agentRunTrace = pgTable(
  'agent_run_trace',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    traceId: varchar('trace_id', { length: 64 }).notNull(),
    agentType: varchar('agent_type', { length: 64 }).notNull(),
    businessRefId: uuid('business_ref_id'),
    triggeredBy: uuid('triggered_by').references(() => sysUser.id),
    modelConfigId: uuid('model_config_id').references(() => aiModelConfig.id, {
      onDelete: 'set null',
    }),
    modelName: varchar('model_name', { length: 128 }).notNull(),
    skillPackageId: uuid('skill_package_id'),
    ontologyVersion: varchar('ontology_version', { length: 32 }),
    status: varchar('status', { length: 24 }).notNull(),
    inputSnapshot: jsonb('input_snapshot').notNull(),
    stepsJson: jsonb('steps_json').notNull().default([]),
    outputJson: jsonb('output_json'),
    retryCount: integer('retry_count').notNull().default(0),
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    latencyMs: integer('latency_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_agent_trace_lookup').on(t.agentType, t.businessRefId, t.createdAt)],
);

// ============================================================
// Domain D: 未来扩展预留域 (延迟至后续增量迁移，DOC-04 §5)
// ============================================================

export const capabilityAsset = pgTable(
  'capability_asset',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    capCode: varchar('cap_code', { length: 64 }).notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    summary: text('summary').notNull(),
    capLevel: varchar('cap_level', { length: 24 }).notNull().default('ATOMIC'),
    status: varchar('status', { length: 24 }).notNull().default('DRAFT'),
    sourceProjectId: uuid('source_project_id').references(() => project.id, {
      onDelete: 'set null',
    }),
    producerDept: varchar('producer_dept', { length: 64 }).notNull(),
    ownerDept: varchar('owner_dept', { length: 64 }).notNull(),
    ownerUserId: uuid('owner_user_id').references(() => sysUser.id),
    deliveryForm: varchar('delivery_form', { length: 32 }).notNull().default('SERVICE_API'),
    techStackJson: jsonb('tech_stack_json').notNull().default({}),
    dependencySpecJson: jsonb('dependency_spec_json').notNull().default({}),
    interfaceSpecJson: jsonb('interface_spec_json').notNull().default({}),
    visibilityScope: varchar('visibility_scope', { length: 24 })
      .notNull()
      .default('PUBLIC_INTERNAL'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_cap_owner_status').on(t.ownerDept, t.status, t.visibilityScope)],
);

export const entityLink = pgTable(
  'entity_link',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceType: varchar('source_type', { length: 32 }).notNull(),
    sourceId: uuid('source_id').notNull(),
    relationType: varchar('relation_type', { length: 32 }).notNull(),
    targetType: varchar('target_type', { length: 32 }).notNull(),
    targetId: uuid('target_id').notNull(),
    propertiesJson: jsonb('properties_json').notNull().default({}),
    confidence: numeric('confidence', { precision: 3, scale: 2, mode: 'number' })
      .notNull()
      .default(1.0),
    isVerified: boolean('is_verified').notNull().default(false),
    createdBy: uuid('created_by').references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_entity_link_edge').on(
      t.sourceType,
      t.sourceId,
      t.relationType,
      t.targetType,
      t.targetId,
    ),
    index('idx_link_source').on(t.sourceType, t.sourceId, t.relationType),
    index('idx_link_target').on(t.targetType, t.targetId, t.relationType),
  ],
);

export const v5PgTables = {
  sysUser,
  sysSession,
  sysConfig,
  sysDict,
  sysNotification,
  businessAuditLog,
  aiModelConfig,
  aiAgentRoute,
  stageDefinition,
  projectBatch,
  project,
  projectMember,
  activity,
  rubric,
  reviewKind,
  review,
  reviewCodeSeq,
  reviewActivitySpec,
  reviewExecution,
  reviewExecutionExpert,
  reviewSubmission,
  reviewExecutionObjective,
  agentRunTrace,
  task,
  taskProject,
  dashboardAnalysis,
} as const;
