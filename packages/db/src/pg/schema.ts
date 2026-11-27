import { sql } from 'drizzle-orm';
import {
  bigint,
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
  baseUrl: varchar('base_url', { length: 512 }).notNull(),
  apiKeyEncrypted: text('api_key_encrypted').notNull(),
  apiKeyMask: varchar('api_key_mask', { length: 32 }).notNull(),
  modelName: varchar('model_name', { length: 128 }).notNull(),
  defaultParamsJson: jsonb('default_params_json').notNull().default({ temperature: 0.1, max_tokens: 8192 }),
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
  primaryModelId: uuid('primary_model_id').references(() => aiModelConfig.id, { onDelete: 'set null' }),
  fallbackModelId: uuid('fallback_model_id').references(() => aiModelConfig.id, { onDelete: 'set null' }),
  updatedBy: uuid('updated_by').references(() => sysUser.id),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ============================================================
// Domain B: 流程模块 + 评审模块 (15 tables)
// ============================================================

export const skillPackage = pgTable(
  'skill_package',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    packageCode: varchar('package_code', { length: 64 }).notNull(),
    packageType: varchar('package_type', { length: 32 }).notNull(),
    name: varchar('name', { length: 128 }).notNull(),
    version: varchar('version', { length: 32 }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('DRAFT'),
    revision: integer('revision').notNull().default(1),
    schemaJson: jsonb('schema_json').notNull(),
    sopMarkdown: text('sop_markdown').notNull().default(''),
    changeSummary: text('change_summary'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => sysUser.id),
    publishedBy: uuid('published_by').references(() => sysUser.id),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_skill_code_version').on(t.packageCode, t.version),
    index('idx_skill_active').on(t.packageType, t.packageCode, t.status),
  ],
);

export const stageDefinition = pgTable(
  'stage_definition',
  {
    stageCode: varchar('stage_code', { length: 32 }).primaryKey(),
    name: varchar('name', { length: 64 }).notNull(),
    sortOrder: smallint('sort_order').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    revision: integer('revision').notNull().default(1),
    updatedBy: uuid('updated_by').references(() => sysUser.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_stage_def_order')
      .on(t.sortOrder)
      .where(sql`${t.isActive} = true`),
  ],
);

export const stageReviewBinding = pgTable(
  'stage_review_binding',
  {
    stageCode: varchar('stage_code', { length: 32 })
      .notNull()
      .references(() => stageDefinition.stageCode),
    packageCode: varchar('package_code', { length: 64 }).notNull(),
    sortOrder: smallint('sort_order').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.stageCode, t.packageCode] })],
);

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
    currentNodeId: uuid('current_node_id'),
    status: varchar('status', { length: 16 }).notNull().default('IN_PROGRESS'),
    visibilityScope: varchar('visibility_scope', { length: 24 }).notNull().default('PUBLIC_INTERNAL'),
    metaJson: jsonb('meta_json').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('idx_project_dept_status').on(t.deptCode, t.status)],
);

export const projectMember = pgTable(
  'project_member',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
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

export const projectNode = pgTable(
  'project_node',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    stageCode: varchar('stage_code', { length: 32 })
      .notNull()
      .references(() => stageDefinition.stageCode),
    stageName: varchar('stage_name', { length: 64 }).notNull(),
    stageOrder: smallint('stage_order').notNull(),
    nodeStatus: varchar('node_status', { length: 16 }).notNull().default('NOT_STARTED'),
    submittedBy: uuid('submitted_by').references(() => sysUser.id),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_project_node_stage').on(t.projectId, t.stageCode),
    uniqueIndex('uq_project_node_order').on(t.projectId, t.stageOrder),
  ],
);

export const reviewTask = pgTable(
  'review_task',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    nodeId: uuid('node_id')
      .notNull()
      .references(() => projectNode.id, { onDelete: 'restrict' }),
    packageCode: varchar('package_code', { length: 64 }).notNull(),
    displayName: varchar('display_name', { length: 128 }).notNull(),
    sortOrder: smallint('sort_order').notNull().default(1),
    rubricPackageId: uuid('rubric_package_id').references(() => skillPackage.id),
    status: varchar('status', { length: 16 }).notNull().default('NOT_STARTED'),
    currentRoundId: uuid('current_round_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_review_task_node_pkg').on(t.nodeId, t.packageCode),
    index('idx_review_task_project').on(t.projectId, t.status),
  ],
);

export const reviewRound = pgTable(
  'review_round',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => reviewTask.id, { onDelete: 'restrict' }),
    roundNo: integer('round_no').notNull(),
    rubricPackageId: uuid('rubric_package_id')
      .notNull()
      .references(() => skillPackage.id),
    scoreCap: numeric('score_cap', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    passScore: numeric('pass_score', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    status: varchar('status', { length: 16 }).notNull().default('SCORING'),
    submittedExpertCount: integer('submitted_expert_count'),
    avgScore: numeric('avg_score', { precision: 5, scale: 2, mode: 'number' }),
    finalScore: numeric('final_score', { precision: 5, scale: 2, mode: 'number' }),
    isCapped: boolean('is_capped'),
    isPassed: boolean('is_passed'),
    summaryComment: text('summary_comment'),
    completedBy: uuid('completed_by').references(() => sysUser.id),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    voidReason: text('void_reason'),
    voidedBy: uuid('voided_by').references(() => sysUser.id),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_round_no_active')
      .on(t.taskId, t.roundNo)
      .where(sql`${t.status} <> 'VOIDED'`),
    uniqueIndex('uq_round_one_scoring')
      .on(t.taskId)
      .where(sql`${t.status} = 'SCORING'`),
  ],
);

export const reviewRoundExpert = pgTable(
  'review_round_expert',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roundId: uuid('round_id')
      .notNull()
      .references(() => reviewRound.id, { onDelete: 'restrict' }),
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
    uniqueIndex('uq_round_expert_user').on(t.roundId, t.userId),
    index('idx_round_expert_user').on(t.userId, t.status),
  ],
);

export const reviewSubmission = pgTable(
  'review_submission',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    roundId: uuid('round_id')
      .notNull()
      .references(() => reviewRound.id, { onDelete: 'restrict' }),
    reviewerType: varchar('reviewer_type', { length: 16 }).notNull().default('HUMAN'),
    reviewerId: uuid('reviewer_id').references(() => sysUser.id),
    agentTraceId: uuid('agent_trace_id'),
    status: varchar('status', { length: 16 }).notNull().default('DRAFT'),
    scoresJson: jsonb('scores_json').notNull().default({ dimensions: [] }),
    totalScore: numeric('total_score', { precision: 5, scale: 2, mode: 'number' }),
    overallComment: text('overall_comment').notNull().default(''),
    evidenceRefs: jsonb('evidence_refs').notNull().default([]),
    returnCount: integer('return_count').notNull().default(0),
    lastReturnReason: text('last_return_reason'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_active_submission')
      .on(t.roundId, t.reviewerType, sql`COALESCE(${t.reviewerId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
      .where(sql`${t.status} <> 'DISCARDED'`),
    index('idx_submission_round_status').on(t.roundId, t.status),
  ],
);

export const reviewScoreItem = pgTable(
  'review_score_item',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    submissionId: uuid('submission_id')
      .notNull()
      .references(() => reviewSubmission.id, { onDelete: 'cascade' }),
    roundId: uuid('round_id')
      .notNull()
      .references(() => reviewRound.id, { onDelete: 'restrict' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    rubricPackageId: uuid('rubric_package_id')
      .notNull()
      .references(() => skillPackage.id),
    reviewerType: varchar('reviewer_type', { length: 16 }).notNull(),
    dimensionId: varchar('dimension_id', { length: 64 }).notNull(),
    itemId: varchar('item_id', { length: 64 }).notNull(),
    categoryTag: varchar('category_tag', { length: 64 }),
    score: numeric('score', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    maxScore: numeric('max_score', { precision: 5, scale: 2, mode: 'number' }).notNull(),
    itemComment: text('item_comment'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_score_item_analytics').on(t.categoryTag, t.projectId, t.createdAt),
    index('idx_score_item_round').on(t.roundId, t.reviewerType),
  ],
);

export const artifact = pgTable(
  'artifact',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'restrict' }),
    fileName: varchar('file_name', { length: 255 }).notNull(),
    fileExt: varchar('file_ext', { length: 16 }).notNull(),
    mimeType: varchar('mime_type', { length: 128 }).notNull(),
    fileSizeBytes: bigint('file_size_bytes', { mode: 'number' }).notNull(),
    fileHash: char('file_hash', { length: 64 }).notNull(),
    storageUri: text('storage_uri').notNull(),
    previewPdfUri: text('preview_pdf_uri'),
    parsedMarkdownUri: text('parsed_markdown_uri'),
    parseStatus: varchar('parse_status', { length: 16 }).notNull().default('NOT_REQUIRED'),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_artifact_project').on(t.projectId, t.createdAt),
    index('idx_artifact_hash').on(t.fileHash),
  ],
);

export const reviewRoundArtifact = pgTable(
  'review_round_artifact',
  {
    roundId: uuid('round_id')
      .notNull()
      .references(() => reviewRound.id, { onDelete: 'restrict' }),
    artifactId: uuid('artifact_id')
      .notNull()
      .references(() => artifact.id, { onDelete: 'restrict' }),
  },
  (t) => [
    primaryKey({ columns: [t.roundId, t.artifactId] }),
    index('idx_round_artifact_artifact').on(t.artifactId),
  ],
);

export const asyncJob = pgTable(
  'async_job',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    jobType: varchar('job_type', { length: 64 }).notNull(),
    payloadJson: jsonb('payload_json').notNull(),
    status: varchar('status', { length: 16 }).notNull().default('PENDING'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedBy: varchar('locked_by', { length: 64 }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    resultJson: jsonb('result_json'),
    lastError: text('last_error'),
    createdBy: uuid('created_by').references(() => sysUser.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_async_job_dequeue')
      .on(t.status, t.runAfter, t.id)
      .where(sql`${t.status} = 'PENDING'`),
  ],
);

export const domainEventOutbox = pgTable(
  'domain_event_outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    eventType: varchar('event_type', { length: 64 }).notNull(),
    aggregateType: varchar('aggregate_type', { length: 64 }).notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    payloadJson: jsonb('payload_json').notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_outbox_unprocessed')
      .on(t.id)
      .where(sql`${t.processedAt} IS NULL`),
  ],
);

// ============================================================
// Domain C: Agent Harness 工程底座 (3 tables)
// ============================================================

export const agentRunTrace = pgTable(
  'agent_run_trace',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    traceId: varchar('trace_id', { length: 64 }).notNull(),
    agentType: varchar('agent_type', { length: 64 }).notNull(),
    businessRefId: uuid('business_ref_id'),
    triggeredBy: uuid('triggered_by').references(() => sysUser.id),
    modelConfigId: uuid('model_config_id').references(() => aiModelConfig.id, { onDelete: 'set null' }),
    modelName: varchar('model_name', { length: 128 }).notNull(),
    skillPackageId: uuid('skill_package_id').references(() => skillPackage.id),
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

export const agentEvalCase = pgTable('agent_eval_case', {
  id: uuid('id').primaryKey().defaultRandom(),
  agentType: varchar('agent_type', { length: 64 }).notNull(),
  caseName: varchar('case_name', { length: 255 }).notNull(),
  sourceTraceId: uuid('source_trace_id').references(() => agentRunTrace.id, { onDelete: 'set null' }),
  inputPayload: jsonb('input_payload').notNull(),
  expectedOutput: jsonb('expected_output').notNull(),
  evalCriteriaJson: jsonb('eval_criteria_json').notNull().default({}),
  isActive: boolean('is_active').notNull().default(true),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => sysUser.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const agentEvalRun = pgTable('agent_eval_run', {
  id: uuid('id').primaryKey().defaultRandom(),
  agentType: varchar('agent_type', { length: 64 }).notNull(),
  targetModelConfigId: uuid('target_model_config_id').references(() => aiModelConfig.id, { onDelete: 'set null' }),
  targetModelName: varchar('target_model_name', { length: 128 }).notNull(),
  targetSkillId: uuid('target_skill_id').references(() => skillPackage.id),
  totalCases: integer('total_cases').notNull(),
  passedCases: integer('passed_cases').notNull(),
  metricsJson: jsonb('metrics_json').notNull(),
  caseResultsJson: jsonb('case_results_json').notNull().default([]),
  triggeredBy: uuid('triggered_by')
    .notNull()
    .references(() => sysUser.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ============================================================
// Domain D: V3 Ontology-Lite 预留域 (物理建表延迟至 V3 增量迁移，DOC-04 §3.5)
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
    sourceProjectId: uuid('source_project_id').references(() => project.id, { onDelete: 'set null' }),
    producerDept: varchar('producer_dept', { length: 64 }).notNull(),
    ownerDept: varchar('owner_dept', { length: 64 }).notNull(),
    ownerUserId: uuid('owner_user_id').references(() => sysUser.id),
    deliveryForm: varchar('delivery_form', { length: 32 }).notNull().default('SERVICE_API'),
    techStackJson: jsonb('tech_stack_json').notNull().default({}),
    dependencySpecJson: jsonb('dependency_spec_json').notNull().default({}),
    interfaceSpecJson: jsonb('interface_spec_json').notNull().default({}),
    visibilityScope: varchar('visibility_scope', { length: 24 }).notNull().default('PUBLIC_INTERNAL'),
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
    confidence: numeric('confidence', { precision: 3, scale: 2, mode: 'number' }).notNull().default(1.0),
    isVerified: boolean('is_verified').notNull().default(false),
    createdBy: uuid('created_by').references(() => sysUser.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('uq_entity_link_edge').on(t.sourceType, t.sourceId, t.relationType, t.targetType, t.targetId),
    index('idx_link_source').on(t.sourceType, t.sourceId, t.relationType),
    index('idx_link_target').on(t.targetType, t.targetId, t.relationType),
  ],
);

export const v1PgTables = {
  sysUser,
  sysSession,
  sysConfig,
  sysDict,
  sysNotification,
  businessAuditLog,
  aiModelConfig,
  aiAgentRoute,
  skillPackage,
  stageDefinition,
  stageReviewBinding,
  project,
  projectMember,
  projectNode,
  reviewTask,
  reviewRound,
  reviewRoundExpert,
  reviewSubmission,
  reviewScoreItem,
  artifact,
  reviewRoundArtifact,
  asyncJob,
  domainEventOutbox,
  agentRunTrace,
  agentEvalCase,
  agentEvalRun,
} as const;
