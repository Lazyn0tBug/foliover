import fs from 'node:fs';
import path from 'pathe';
import { DatabaseSync } from 'node:sqlite';
import { readEnv } from '../../infrastructure/src/env.ts';

export type DbClient = DatabaseSync;

export function openDatabase(dbPath?: string): DbClient {
  const target =
    dbPath ?? readEnv().DB_PATH ?? path.resolve(process.cwd(), 'data', 'foliover.sqlite');
  if (target !== ':memory:') {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  }
  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  return db;
}

export function withTransaction<T>(db: DbClient, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors when already aborted
    }
    throw err;
  }
}

export function runMigrations(db: DbClient): void {
  const existingSubTbl = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='review_submission'")
    .get() as { name?: string } | undefined;
  if (existingSubTbl?.name) {
    const cols = db.prepare('PRAGMA table_info(review_submission)').all() as Array<{
      name: string;
    }>;
    const hasExecutionId = cols.some((c) => c.name === 'execution_id');
    // v7：评分模型 3.0 不兼容 2.0（review_submission 改存专家评分 score_json）。
    // 旧库不自动删除，提示删除后按种子重建，避免误删数据。
    if (hasExecutionId && !cols.some((c) => c.name === 'score_json')) {
      throw new Error(
        '本地数据库是评分模型 2.0 结构，v7（评分模型 3.0）不兼容：请执行 bun run db:reset -- --yes（或手动删除本地 SQLite 文件：默认 data/foliover.sqlite，或 DB_PATH 指向的文件）后重启，系统会按种子数据重建。',
      );
    }
    if (!hasExecutionId) {
      db.exec('PRAGMA foreign_keys = OFF;');
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>;
      for (const tbl of tables) {
        const safeName = `"${String(tbl.name).replace(/"/g, '""')}"`;
        db.exec(`DROP TABLE IF EXISTS ${safeName};`);
      }
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  db.exec(`
    -- Domain A: 基础支撑、模型管理与双层权限 (8 tables)
    CREATE TABLE IF NOT EXISTS sys_user (
      id                    TEXT PRIMARY KEY,
      username              TEXT NOT NULL UNIQUE,
      password_hash         TEXT NOT NULL,
      display_name          TEXT NOT NULL,
      emp_no                TEXT,
      dept_code             TEXT NOT NULL,
      industry_code         TEXT NOT NULL,
      job_grade             TEXT,
      is_expert             INTEGER NOT NULL DEFAULT 0,
      platform_role         TEXT NOT NULL DEFAULT 'USER' CHECK (platform_role IN ('SYS_ADMIN', 'BIZ_ADMIN', 'USER')),
      status                TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until          TEXT,
      must_change_pwd       INTEGER NOT NULL DEFAULT 1,
      last_login_at         TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sys_user_dept ON sys_user (dept_code, status);
    CREATE INDEX IF NOT EXISTS idx_sys_user_expert ON sys_user (industry_code) WHERE is_expert = 1 AND status = 'ACTIVE';

    CREATE TABLE IF NOT EXISTS sys_session (
      id                    TEXT PRIMARY KEY,
      user_id               TEXT NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
      token_hash            TEXT NOT NULL UNIQUE,
      ip_address            TEXT,
      user_agent            TEXT,
      expires_at            TEXT NOT NULL,
      revoked_at            TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_sys_session_user_exp ON sys_session (user_id, expires_at) WHERE revoked_at IS NULL;

    CREATE TABLE IF NOT EXISTS sys_config (
      config_key            TEXT PRIMARY KEY,
      config_value          TEXT NOT NULL,
      description           TEXT,
      updated_by            TEXT REFERENCES sys_user(id),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sys_dict (
      id                    TEXT PRIMARY KEY,
      dict_type             TEXT NOT NULL,
      dict_code             TEXT NOT NULL,
      dict_label            TEXT NOT NULL,
      sort_order            INTEGER NOT NULL DEFAULT 0,
      extra_json            TEXT NOT NULL DEFAULT '{}',
      is_active             INTEGER NOT NULL DEFAULT 1,
      UNIQUE (dict_type, dict_code)
    );

    CREATE TABLE IF NOT EXISTS sys_notification (
      id                    TEXT PRIMARY KEY,
      recipient_id          TEXT NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
      category              TEXT NOT NULL CHECK (category IN (
        'TODO_START_EXECUTION', 'TODO_SCORE', 'SUBMISSION_RETURNED', 'EXPERT_REPLACED',
        'TODO_COMPLETE', 'EXECUTION_COMPLETED', 'EXECUTION_REVOKED',
        'TODO_START_ROUND', 'ROUND_COMPLETED', 'ROUND_VOIDED', 'NODE_COMPLETED',
        'PROJECT_SUSPENDED', 'PROJECT_RESUMED', 'SYSTEM'
      )),
      title                 TEXT NOT NULL,
      content               TEXT,
      target_url            TEXT,
      ref_entity_id         TEXT,
      is_read               INTEGER NOT NULL DEFAULT 0,
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_notification_inbox ON sys_notification (recipient_id, is_read, created_at DESC);

    CREATE TABLE IF NOT EXISTS business_audit_log (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      trace_id              TEXT NOT NULL,
      actor_id              TEXT REFERENCES sys_user(id),
      actor_role            TEXT NOT NULL,
      action                TEXT NOT NULL,
      target_type           TEXT NOT NULL,
      target_id             TEXT NOT NULL,
      reason                TEXT,
      diff_snapshot         TEXT NOT NULL DEFAULT '{}',
      client_ip             TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_audit_target ON business_audit_log (target_type, target_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON business_audit_log (actor_id, created_at DESC);

    CREATE TRIGGER IF NOT EXISTS trg_audit_no_update
    BEFORE UPDATE ON business_audit_log
    BEGIN
      SELECT RAISE(ABORT, 'business_audit_log is strictly append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete
    BEFORE DELETE ON business_audit_log
    BEGIN
      SELECT RAISE(ABORT, 'business_audit_log is strictly append-only');
    END;

    CREATE TABLE IF NOT EXISTS ai_model_config (
      id                    TEXT PRIMARY KEY,
      display_name          TEXT NOT NULL,
      provider_type         TEXT NOT NULL DEFAULT 'OPENAI_COMPATIBLE' CHECK (provider_type IN ('OPENAI_COMPATIBLE')),
      capability_type       TEXT NOT NULL DEFAULT 'CHAT' CHECK (capability_type IN ('CHAT', 'VISION', 'EMBEDDING')),
      priority              INTEGER NOT NULL DEFAULT 100,
      base_url              TEXT NOT NULL,
      api_key_encrypted     TEXT NOT NULL,
      api_key_mask          TEXT NOT NULL,
      model_name            TEXT NOT NULL,
      default_params_json   TEXT NOT NULL DEFAULT '{"temperature":0.1,"max_tokens":8192}',
      timeout_ms            INTEGER NOT NULL DEFAULT 60000,
      is_active             INTEGER NOT NULL DEFAULT 1,
      last_tested_at        TEXT,
      last_test_status      TEXT CHECK (last_test_status IN ('OK', 'FAILED')),
      last_test_latency_ms  INTEGER,
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      updated_by            TEXT REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_agent_route (
      agent_type            TEXT PRIMARY KEY,
      description           TEXT NOT NULL,
      primary_model_id      TEXT REFERENCES ai_model_config(id) ON DELETE SET NULL,
      fallback_model_id     TEXT REFERENCES ai_model_config(id) ON DELETE SET NULL,
      updated_by            TEXT REFERENCES sys_user(id),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Domain B: 极简业务骨架 (4 tables)
    CREATE TABLE IF NOT EXISTS stage_definition (
      stage_code            TEXT PRIMARY KEY,
      name                  TEXT NOT NULL,
      sort_order            INTEGER NOT NULL,
      is_active             INTEGER NOT NULL DEFAULT 1,
      revision              INTEGER NOT NULL DEFAULT 1,
      project_status_label  TEXT,
      updated_by            TEXT REFERENCES sys_user(id),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_def_order ON stage_definition (sort_order) WHERE is_active = 1;

    -- v6：项目批次（项目的属性，只用于筛选与分析，不参与评审规则，不设停用）
    CREATE TABLE IF NOT EXISTS project_batch (
      id                    TEXT PRIMARY KEY,
      batch_code            TEXT NOT NULL UNIQUE,
      name                  TEXT NOT NULL,
      description           TEXT,
      sort_order            INTEGER NOT NULL DEFAULT 1,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS project (
      id                    TEXT PRIMARY KEY,
      project_code          TEXT NOT NULL UNIQUE,
      name                  TEXT NOT NULL,
      description           TEXT,
      dept_code             TEXT NOT NULL,
      industry_code         TEXT NOT NULL,
      owner_id              TEXT NOT NULL REFERENCES sys_user(id),
      current_stage_code    TEXT REFERENCES stage_definition(stage_code),
      visibility_scope      TEXT NOT NULL DEFAULT 'PUBLIC_INTERNAL' CHECK (visibility_scope IN ('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED')),
      batch_id              TEXT REFERENCES project_batch(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_project_dept ON project (dept_code);

    CREATE TABLE IF NOT EXISTS project_member (
      id                    TEXT PRIMARY KEY,
      project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
      user_id               TEXT NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
      project_role          TEXT NOT NULL DEFAULT 'MEMBER' CHECK (project_role IN ('OWNER', 'MEMBER')),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (project_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_project_member_user ON project_member (user_id);

    CREATE TABLE IF NOT EXISTS activity (
      id                    TEXT PRIMARY KEY,
      project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
      activity_type         TEXT NOT NULL DEFAULT 'REVIEW' CHECK (activity_type IN ('REVIEW', 'MONTHLY_AUDIT', 'CHECKPOINT')),
      stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
      stage_name            TEXT NOT NULL,
      stage_order           INTEGER NOT NULL,
      title                 TEXT NOT NULL,
      description           TEXT,
      sort_order            INTEGER NOT NULL DEFAULT 1,
      depends_on_activity_id TEXT REFERENCES activity(id),
      materials_json        TEXT NOT NULL DEFAULT '[]',
      status                TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'IN_PROGRESS', 'PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL', 'CLOSED')),
      current_execution_id  TEXT,
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
      review_id             TEXT REFERENCES review(id)
    );
    CREATE INDEX IF NOT EXISTS idx_activity_project_stage ON activity (project_id, stage_order, sort_order);

    -- Domain C: 评分模型、分支链表执行与 AI 编译追踪 (7 tables)
    ${rubricTableDdl('rubric')}
    CREATE INDEX IF NOT EXISTS idx_rubric_code ON rubric (code, version DESC);

    -- v6：评审种类（长期存在、可配置，绑定一个研发阶段；只停用不删除）
    CREATE TABLE IF NOT EXISTS review_kind (
      kind_code             TEXT PRIMARY KEY,
      name                  TEXT NOT NULL,
      stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
      allow_late_join       INTEGER NOT NULL DEFAULT 0,
      sort_order            INTEGER NOT NULL DEFAULT 1,
      is_active             INTEGER NOT NULL DEFAULT 1,
      revision              INTEGER NOT NULL DEFAULT 1,
      updated_by            TEXT REFERENCES sys_user(id),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- v6：跨项目评审（每个项目一个评审项，评审项即 activity.review_id 指向本表）
    CREATE TABLE IF NOT EXISTS review (
      id                    TEXT PRIMARY KEY,
      review_code           TEXT NOT NULL UNIQUE,
      title                 TEXT NOT NULL,
      kind_code             TEXT NOT NULL REFERENCES review_kind(kind_code),
      stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
      rubric_id             TEXT REFERENCES rubric(id),
      rubric_owned          INTEGER NOT NULL DEFAULT 0,
      rubric_confirmed_by   TEXT REFERENCES sys_user(id),
      rubric_confirmed_at   TEXT,
      derived_from_review_id TEXT REFERENCES review(id) ON DELETE SET NULL,
      rubric_lock_user_id   TEXT REFERENCES sys_user(id),
      rubric_lock_expires_at TEXT,
      materials_json        TEXT NOT NULL DEFAULT '[]',
      status                TEXT NOT NULL DEFAULT 'PLANNING' CHECK (status IN ('PLANNING', 'IN_PROGRESS', 'CLOSED')),
      dispatch_params_json  TEXT,
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_review_kind_status ON review (kind_code, status);

    -- v7.4：评审编号计数（按年份，原子递增；编号不复用，废弃的评审不退号）
    CREATE TABLE IF NOT EXISTS review_code_seq (
      year                  INTEGER PRIMARY KEY,
      last_seq              INTEGER NOT NULL CHECK (last_seq >= 0)
    );

    CREATE TABLE IF NOT EXISTS review_activity_spec (
      activity_id           TEXT PRIMARY KEY REFERENCES activity(id) ON DELETE CASCADE,
      rubric_id             TEXT REFERENCES rubric(id),
      allow_retry           INTEGER NOT NULL DEFAULT 1,
      max_attempts          INTEGER,
      retry_score_caps_json TEXT NOT NULL DEFAULT '[]',
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS review_execution (
      id                    TEXT PRIMARY KEY,
      activity_id           TEXT NOT NULL REFERENCES activity(id) ON DELETE RESTRICT,
      parent_execution_id   TEXT REFERENCES review_execution(id),
      depth                 INTEGER NOT NULL CHECK (depth >= 1),
      sequence_no           INTEGER NOT NULL CHECK (sequence_no >= 1),
      lifecycle_status      TEXT NOT NULL DEFAULT 'PREPARING' CHECK (lifecycle_status IN ('PREPARING', 'SCORING', 'COMPLETED')),
      outcome               TEXT CHECK (outcome IS NULL OR outcome IN ('PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL')),
      is_revoked            INTEGER NOT NULL DEFAULT 0 CHECK (is_revoked IN (0, 1)),
      revoke_reason         TEXT,
      revoked_by            TEXT REFERENCES sys_user(id),
      revoked_at            TEXT,
      rubric_id             TEXT REFERENCES rubric(id),
      rubric_snapshot_json  TEXT NOT NULL,
      sop_snapshot          TEXT NOT NULL DEFAULT '',
      materials_snapshot_json TEXT NOT NULL DEFAULT '[]',
      score_cap             REAL,
      submitted_expert_count INTEGER,
      total_score           REAL,                          -- v7：总分（含加分，封顶前）
      final_score           REAL,
      is_capped             INTEGER,
      overall_score_json    TEXT,                          -- v7：总体评分，出分时一次写入
      summary_comment       TEXT,
      completed_by          TEXT REFERENCES sys_user(id),
      completed_at          TEXT,
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (is_revoked = 0 OR (lifecycle_status = 'COMPLETED' AND revoke_reason IS NOT NULL)),
      CHECK (lifecycle_status <> 'COMPLETED' OR outcome IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_active_root
      ON review_execution (activity_id)
      WHERE parent_execution_id IS NULL AND is_revoked = 0;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_active_child
      ON review_execution (activity_id, parent_execution_id)
      WHERE parent_execution_id IS NOT NULL AND is_revoked = 0;
    CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_in_flight
      ON review_execution (activity_id)
      WHERE lifecycle_status IN ('PREPARING', 'SCORING');

    CREATE TABLE IF NOT EXISTS review_execution_expert (
      id                    TEXT PRIMARY KEY,
      execution_id          TEXT NOT NULL REFERENCES review_execution(id) ON DELETE RESTRICT,
      user_id               TEXT NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
      assign_mode           TEXT NOT NULL CHECK (assign_mode IN ('MANUAL', 'SUGGESTED', 'CARRY_OVER', 'REPLACEMENT', 'TASK')),
      status                TEXT NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED', 'REPLACED')),
      replaced_by_user_id   TEXT REFERENCES sys_user(id),
      replace_reason        TEXT,
      assigned_by           TEXT NOT NULL REFERENCES sys_user(id),
      assigned_at           TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (execution_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_exec_expert_user ON review_execution_expert (user_id, status);

    -- v7：专家评分（提交时写入，出分前重新提交覆盖；不设草稿与退回）
    CREATE TABLE IF NOT EXISTS review_submission (
      id                    TEXT PRIMARY KEY,
      execution_id          TEXT NOT NULL REFERENCES review_execution(id) ON DELETE RESTRICT,
      expert_id             TEXT NOT NULL REFERENCES sys_user(id),
      score_json            TEXT NOT NULL,
      overall_comment       TEXT NOT NULL DEFAULT '',
      submitted_at          TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (execution_id, expert_id)
    );

${OBJECTIVE_TABLE_DDL}

    CREATE TABLE IF NOT EXISTS agent_run_trace (
      id                    TEXT PRIMARY KEY,
      trace_id              TEXT NOT NULL,
      agent_type            TEXT NOT NULL,
      business_ref_id       TEXT,
      triggered_by          TEXT REFERENCES sys_user(id),
      model_config_id       TEXT REFERENCES ai_model_config(id) ON DELETE SET NULL,
      model_name            TEXT NOT NULL,
      skill_package_id      TEXT,
      ontology_version      TEXT,
      status                TEXT NOT NULL CHECK (status IN ('RUNNING', 'SUCCEEDED', 'DEGRADED', 'FAILED')),
      input_snapshot        TEXT NOT NULL,
      steps_json            TEXT NOT NULL DEFAULT '[]',
      output_json           TEXT,
      retry_count           INTEGER NOT NULL DEFAULT 0,
      prompt_tokens         INTEGER NOT NULL DEFAULT 0,
      completion_tokens     INTEGER NOT NULL DEFAULT 0,
      latency_ms            INTEGER,
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_agent_trace_lookup ON agent_run_trace (agent_type, business_ref_id, created_at DESC);

    -- v6：通用任务（一位承办人 + 若干项目），不设截止时间：催办在线下进行
    CREATE TABLE IF NOT EXISTS task (
      id                    TEXT PRIMARY KEY,
      task_type             TEXT NOT NULL CHECK (task_type IN ('REVIEW')),
      title                 TEXT NOT NULL,
      assignee_id           TEXT NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
      assignee_role         TEXT NOT NULL DEFAULT 'EXPERT',
      source_type           TEXT NOT NULL CHECK (source_type IN ('REVIEW')),
      source_id             TEXT NOT NULL,
      status                TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'DONE', 'CANCELLED')),
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_task_source ON task (source_type, source_id);
    CREATE INDEX IF NOT EXISTS idx_task_owner ON task (assignee_id, status);

    CREATE TABLE IF NOT EXISTS task_project (
      task_id               TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
      project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
      sort_order            INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (task_id, project_id)
    );
    CREATE INDEX IF NOT EXISTS idx_task_project_project ON task_project (project_id);

    -- v6 第 6 步：看板 AI 分析存档（只追加；成功生成的分析才保存）
    CREATE TABLE IF NOT EXISTS dashboard_analysis (
      id                    TEXT PRIMARY KEY,
      scope_type            TEXT NOT NULL CHECK (scope_type IN ('OVERVIEW', 'PROJECT')),
      scope_key             TEXT NOT NULL,
      scope_json            TEXT NOT NULL,
      data_fingerprint      TEXT NOT NULL,
      input_snapshot_json   TEXT NOT NULL DEFAULT '{}',
      output_json           TEXT NOT NULL,
      model_name            TEXT NOT NULL,
      trace_record_id       TEXT REFERENCES agent_run_trace(id) ON DELETE SET NULL,
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dashboard_analysis_scope ON dashboard_analysis (scope_key, created_at DESC);
  `);

  migrateModelPriority(db);
  migrateUserJobGrade(db);
  migrateProjectBatch(db);
  migrateDerivedProjectStatus(db);
  migrateReviewItems(db);
  migrateTaskDispatch(db);
  migrateObjectiveCounts(db);
  migrateRubricVersions(db);
  migrateV74(db);
  ensureQueryIndexes(db);
}

/**
 * 2026-12-17（迁移 0012 的 SQLite 版）：按外键查询的普通索引。
 * 新库与旧库都在这里建：放在所有迁移之后，旧库此时已补齐 review.rubric_id 等列，
 * 前面的迁移若重建了表也会在这里重新建上；IF NOT EXISTS 保证每次启动可重复执行。
 */
function ensureQueryIndexes(db: DbClient): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_exec_activity
      ON review_execution (activity_id, sequence_no, depth, created_at);
    CREATE INDEX IF NOT EXISTS idx_review_rubric ON review (rubric_id);
  `);
}

/**
 * v7.4（迁移 0011 的 SQLite 版）：评审增加派生来源与修改锁两列；
 * 所有评审项的再评规则改取所用评分模型版本里的再评规则，与原设定不同的写一条审计
 * （已有执行节点与结论不重算）；然后删除 rubric.revision、review 的确认修订号与再评约定、
 * review_kind 的默认评分模型与默认再评规则。各步按列是否存在判断，可重复执行。
 */
function migrateV74(db: DbClient): void {
  const cols = (t: string) =>
    new Set(
      (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name),
    );
  const review = cols('review');
  if (!review.has('derived_from_review_id')) {
    db.exec(`
      ALTER TABLE review ADD COLUMN derived_from_review_id TEXT REFERENCES review(id) ON DELETE SET NULL;
      ALTER TABLE review ADD COLUMN rubric_lock_user_id TEXT REFERENCES sys_user(id);
      ALTER TABLE review ADD COLUMN rubric_lock_expires_at TEXT;
    `);
  }
  const rubric = cols('rubric');
  const kind = cols('review_kind');
  const needsDrop =
    rubric.has('revision') ||
    review.has('rubric_confirmed_revision') ||
    review.has('retry_policy_json') ||
    kind.has('default_rubric_code') ||
    kind.has('default_retry_policy_json');
  if (!needsDrop) return;
  withTransaction(db, () => {
    syncSpecRetryFromRubric(db);
    if (rubric.has('revision')) db.exec('ALTER TABLE rubric DROP COLUMN revision;');
    if (review.has('rubric_confirmed_revision'))
      db.exec('ALTER TABLE review DROP COLUMN rubric_confirmed_revision;');
    if (review.has('retry_policy_json'))
      db.exec('ALTER TABLE review DROP COLUMN retry_policy_json;');
    if (kind.has('default_rubric_code'))
      db.exec('ALTER TABLE review_kind DROP COLUMN default_rubric_code;');
    if (kind.has('default_retry_policy_json'))
      db.exec('ALTER TABLE review_kind DROP COLUMN default_retry_policy_json;');
  });
}

interface SpecRetryRow {
  activity_id: string;
  rubric_id: string | null;
  allow_retry: number;
  max_attempts: number | null;
  retry_score_caps_json: string;
  schema_json: string | null;
}

/** 评审项的再评规则取所用版本（评审项自己的版本，没有则取评审的版本）里的 defaultRetryPolicy。 */
function syncSpecRetryFromRubric(db: DbClient): void {
  const rows = db
    .prepare(
      `SELECT s.activity_id, COALESCE(s.rubric_id, rv.rubric_id) AS rubric_id,
              s.allow_retry, s.max_attempts, s.retry_score_caps_json, r.schema_json
         FROM review_activity_spec s
         JOIN activity a ON a.id = s.activity_id
         JOIN review rv ON rv.id = a.review_id
         LEFT JOIN rubric r ON r.id = COALESCE(s.rubric_id, rv.rubric_id)`,
    )
    .all() as unknown as SpecRetryRow[];
  const update = db.prepare(
    `UPDATE review_activity_spec
        SET allow_retry = ?, max_attempts = ?, retry_score_caps_json = ?, updated_at = datetime('now')
      WHERE activity_id = ?`,
  );
  const audit = db.prepare(
    `INSERT INTO business_audit_log
       (trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot)
     VALUES ('migration-0011', NULL, 'SYSTEM', 'ACTIVITY_RETRY_POLICY_MIGRATED', 'ACTIVITY', ?, ?, ?)`,
  );
  for (const row of rows) {
    if (!row.schema_json) continue;
    const policy = (JSON.parse(row.schema_json) as { defaultRetryPolicy?: MigratedRetryPolicy })
      .defaultRetryPolicy;
    if (!policy) continue;
    const after = {
      allowRetry: !!policy.allowRetry,
      maxAttempts: policy.maxAttempts ?? null,
      attemptScoreCaps: policy.attemptScoreCaps ?? [],
    };
    const before = {
      allowRetry: row.allow_retry === 1,
      maxAttempts: row.max_attempts,
      attemptScoreCaps: JSON.parse(row.retry_score_caps_json) as number[],
    };
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    update.run(
      after.allowRetry ? 1 : 0,
      after.maxAttempts,
      JSON.stringify(after.attemptScoreCaps),
      row.activity_id,
    );
    audit.run(
      row.activity_id,
      'v7.4：再评规则改为所用评分模型版本里的再评规则',
      JSON.stringify({ rubricId: row.rubric_id, before, after }),
    );
  }
}

interface MigratedRetryPolicy {
  allowRetry: boolean;
  maxAttempts?: number | null;
  attemptScoreCaps?: number[];
}

/**
 * v7.3：评分模型一行一个版本，只有内容、版本号（同一编码下递增的整数）与是否完成
 * （completed_at 为空即编辑中，所属评审开评时写入）。修改、锁定与确认在 review 上。
 */
function rubricTableDdl(name: string): string {
  return `
    CREATE TABLE IF NOT EXISTS ${name} (
      id                    TEXT PRIMARY KEY,
      code                  TEXT NOT NULL,
      name                  TEXT NOT NULL,
      version               INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
      completed_at          TEXT,
      source_type           TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source_type IN ('MANUAL', 'EXCEL_AI_COMPILED', 'CLONE')),
      source_meta_json      TEXT NOT NULL DEFAULT '{}',
      schema_json           TEXT NOT NULL,
      sop_markdown          TEXT NOT NULL DEFAULT '',
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (code, version)
    );`;
}

/**
 * v7.3：旧库的 rubric 有状态与发布列、版本号是文字。SQLite 不能删外键列，
 * 按新结构建新表、搬数据、删旧表、改名（关掉外键检查，ID 不变，引用不受影响；
 * 不先改旧表名，因为 SQLite 改名会把其他表的外键一并改指旧表）：
 * 版本号在同一编码下按创建顺序重编为 1、2、3…，旧评分模型一律视为已完成；
 * 评审种类的默认评分模型改指编码；review 补上修改与确认列。
 */
function migrateRubricVersions(db: DbClient): void {
  const reviewCols = db.prepare('PRAGMA table_info(review)').all() as Array<{ name: string }>;
  if (!reviewCols.some((c) => c.name === 'rubric_owned')) {
    db.exec(`
      ALTER TABLE review ADD COLUMN rubric_owned INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE review ADD COLUMN rubric_confirmed_by TEXT REFERENCES sys_user(id);
      ALTER TABLE review ADD COLUMN rubric_confirmed_at TEXT;
      ALTER TABLE review ADD COLUMN rubric_confirmed_revision INTEGER;
    `);
  }
  const rubricCols = db.prepare('PRAGMA table_info(rubric)').all() as Array<{ name: string }>;
  const kindCols = db.prepare('PRAGMA table_info(review_kind)').all() as Array<{ name: string }>;
  const oldRubric = rubricCols.some((c) => c.name === 'status');
  const oldKind = kindCols.some((c) => c.name === 'default_rubric_id');
  if (!oldRubric && !oldKind) return;
  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    withTransaction(db, () => {
      if (oldRubric) {
        db.exec(`
          DROP INDEX IF EXISTS idx_rubric_status;
          DROP INDEX IF EXISTS idx_rubric_code;
          ${rubricTableDdl('rubric_v73')}
          INSERT INTO rubric_v73 (id, code, name, version, completed_at, source_type, source_meta_json,
                              schema_json, sop_markdown, created_by, created_at, updated_at)
          SELECT id, code, name,
                 ROW_NUMBER() OVER (PARTITION BY code ORDER BY created_at, id),
                 COALESCE(published_at, updated_at), source_type, source_meta_json,
                 schema_json, sop_markdown, created_by, created_at, updated_at
            FROM rubric;
          DROP TABLE rubric;
          ALTER TABLE rubric_v73 RENAME TO rubric;
          CREATE INDEX IF NOT EXISTS idx_rubric_code ON rubric (code, version DESC);
        `);
      }
      if (oldKind) {
        db.exec(`
          ALTER TABLE review_kind ADD COLUMN default_rubric_code TEXT;
          UPDATE review_kind
             SET default_rubric_code = (SELECT code FROM rubric WHERE rubric.id = review_kind.default_rubric_id);
          CREATE TABLE review_kind_v73 (
            kind_code             TEXT PRIMARY KEY,
            name                  TEXT NOT NULL,
            stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
            default_rubric_code   TEXT,
            default_retry_policy_json TEXT NOT NULL DEFAULT '{"allowRetry":true,"maxAttempts":3}',
            allow_late_join       INTEGER NOT NULL DEFAULT 0,
            sort_order            INTEGER NOT NULL DEFAULT 1,
            is_active             INTEGER NOT NULL DEFAULT 1,
            revision              INTEGER NOT NULL DEFAULT 1,
            updated_by            TEXT REFERENCES sys_user(id),
            updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO review_kind_v73 (kind_code, name, stage_code, default_rubric_code,
                                       default_retry_policy_json, allow_late_join, sort_order,
                                       is_active, revision, updated_by, updated_at)
          SELECT kind_code, name, stage_code, default_rubric_code, default_retry_policy_json,
                 allow_late_join, sort_order, is_active, revision, updated_by, updated_at
            FROM review_kind;
          DROP TABLE review_kind;
          ALTER TABLE review_kind_v73 RENAME TO review_kind;
        `);
      }
    });
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

/**
 * v7.2：客观数据录入个数（应完成、已完成）或「/」；已录完的行在保存时算出结果并存下。
 * 只填了一个个数的行是录入页自动保存的半成品，result_* 为空。
 */
const OBJECTIVE_TABLE_DDL = `
    CREATE TABLE IF NOT EXISTS review_execution_objective (
      execution_id          TEXT NOT NULL REFERENCES review_execution(id) ON DELETE CASCADE,
      item_id               TEXT NOT NULL,
      not_applicable        INTEGER NOT NULL DEFAULT 0 CHECK (not_applicable IN (0, 1)),
      target_count          INTEGER CHECK (target_count IS NULL OR target_count >= 1),
      actual_count          INTEGER CHECK (actual_count IS NULL OR actual_count >= 0),
      result_score          REAL,
      result_passed         INTEGER,
      comment               TEXT NOT NULL DEFAULT '',
      entered_by            TEXT NOT NULL REFERENCES sys_user(id),
      entered_at            TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (execution_id, item_id),
      CHECK (not_applicable = 0 OR (target_count IS NULL AND actual_count IS NULL))
    );`;

/**
 * v7.2：P5.1 的库里客观数据表是 values_json 结构，且 review 有录入人列。
 * P5.1 没有录入接口，表里不会有数据：直接重建该表，并删除录入人列（只由业务管理员录入）。
 */
function migrateObjectiveCounts(db: DbClient): void {
  const objCols = db.prepare('PRAGMA table_info(review_execution_objective)').all() as Array<{
    name: string;
  }>;
  if (objCols.some((c) => c.name === 'values_json')) {
    db.exec('DROP TABLE review_execution_objective;');
    db.exec(OBJECTIVE_TABLE_DDL);
  }
  const reviewCols = db.prepare('PRAGMA table_info(review)').all() as Array<{ name: string }>;
  if (reviewCols.some((c) => c.name === 'data_entry_user_ids_json')) {
    db.exec('ALTER TABLE review DROP COLUMN data_entry_user_ids_json;');
  }
}

/**
 * v6：任务分派。旧库补上评审的分派参数，并放宽专家安排方式，允许来自任务（'TASK'）。
 * SQLite 不能改 CHECK 约束，只能重建 review_execution_expert（没有别的表引用它）。
 */
function migrateTaskDispatch(db: DbClient): void {
  const reviewCols = db.prepare('PRAGMA table_info(review)').all() as Array<{ name: string }>;
  if (!reviewCols.some((c) => c.name === 'dispatch_params_json')) {
    db.exec('ALTER TABLE review ADD COLUMN dispatch_params_json TEXT;');
  }
  const ddl = db
    .prepare(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'review_execution_expert'`,
    )
    .get() as { sql: string } | undefined;
  if (!ddl || ddl.sql.includes("'TASK'")) return;
  db.exec(`
    CREATE TABLE review_execution_expert_v6 (
      id                    TEXT PRIMARY KEY,
      execution_id          TEXT NOT NULL REFERENCES review_execution(id) ON DELETE RESTRICT,
      user_id               TEXT NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
      assign_mode           TEXT NOT NULL CHECK (assign_mode IN ('MANUAL', 'SUGGESTED', 'CARRY_OVER', 'REPLACEMENT', 'TASK')),
      status                TEXT NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED', 'REPLACED')),
      replaced_by_user_id   TEXT REFERENCES sys_user(id),
      replace_reason        TEXT,
      assigned_by           TEXT NOT NULL REFERENCES sys_user(id),
      assigned_at           TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (execution_id, user_id)
    );
    INSERT INTO review_execution_expert_v6 SELECT * FROM review_execution_expert;
    DROP TABLE review_execution_expert;
    ALTER TABLE review_execution_expert_v6 RENAME TO review_execution_expert;
    CREATE INDEX IF NOT EXISTS idx_exec_expert_user ON review_execution_expert (user_id, status);
  `);
}

/** v6：评审项挂到跨项目评审；旧库补上 activity.review_id，并保证每次评审内每个项目只有一个评审项。 */
function migrateReviewItems(db: DbClient): void {
  const cols = db.prepare('PRAGMA table_info(activity)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'review_id')) {
    db.exec('ALTER TABLE activity ADD COLUMN review_id TEXT REFERENCES review(id);');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_activity_review_project ON activity (review_id, project_id) WHERE review_id IS NOT NULL;',
  );
}

/**
 * v6：项目状态改由研发阶段评审通过推出，不再手工维护。
 * 旧库补上阶段的「项目状态」名称，去掉项目与批次的状态欄位。
 */
function migrateDerivedProjectStatus(db: DbClient): void {
  const stageCols = db.prepare('PRAGMA table_info(stage_definition)').all() as Array<{
    name: string;
  }>;
  if (!stageCols.some((c) => c.name === 'project_status_label')) {
    db.exec('ALTER TABLE stage_definition ADD COLUMN project_status_label TEXT;');
  }
  const projectCols = db.prepare('PRAGMA table_info(project)').all() as Array<{ name: string }>;
  if (projectCols.some((c) => c.name === 'status')) {
    db.exec('DROP INDEX IF EXISTS idx_project_dept_status;');
    db.exec('ALTER TABLE project DROP COLUMN status;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_project_dept ON project (dept_code);');
  const batchCols = db.prepare('PRAGMA table_info(project_batch)').all() as Array<{
    name: string;
  }>;
  if (batchCols.some((c) => c.name === 'status')) {
    db.exec('ALTER TABLE project_batch DROP COLUMN status;');
  }
}

/** v6：项目归入批次；旧库补上可空欄位与索引。 */
function migrateProjectBatch(db: DbClient): void {
  const cols = db.prepare('PRAGMA table_info(project)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'batch_id')) {
    db.exec('ALTER TABLE project ADD COLUMN batch_id TEXT REFERENCES project_batch(id);');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_project_batch ON project (batch_id);');
}

/** v6：人员增加职级（只记录，不参与回避或分派）；旧库补上可空欄位。 */
function migrateUserJobGrade(db: DbClient): void {
  const cols = db.prepare('PRAGMA table_info(sys_user)').all() as Array<{ name: string }>;
  if (cols.some((c) => c.name === 'job_grade')) return;
  db.exec('ALTER TABLE sys_user ADD COLUMN job_grade TEXT;');
}

/**
 * 舊資料庫的模型沒有 priority 欄位：補上欄位，並依舊的場景路由排出順序
 * （評分體系編譯的主模型第 1、備用第 2，其餘依建立時間）。ai_agent_route 之後不再使用。
 */
function migrateModelPriority(db: DbClient): void {
  const cols = db.prepare('PRAGMA table_info(ai_model_config)').all() as Array<{ name: string }>;
  if (cols.some((c) => c.name === 'priority')) return;

  db.exec('ALTER TABLE ai_model_config ADD COLUMN priority INTEGER NOT NULL DEFAULT 100;');
  const routes = db
    .prepare(`SELECT agent_type, primary_model_id, fallback_model_id FROM ai_agent_route`)
    .all() as Array<{
    agent_type: string;
    primary_model_id: string | null;
    fallback_model_id: string | null;
  }>;
  const copilot = routes.find((r) => r.agent_type === 'RUBRIC_COPILOT');
  const preferred = [
    copilot?.primary_model_id,
    copilot?.fallback_model_id,
    ...routes.flatMap((r) => [r.primary_model_id, r.fallback_model_id]),
  ].filter((id): id is string => Boolean(id));
  const models = db
    .prepare(`SELECT id FROM ai_model_config ORDER BY created_at ASC`)
    .all() as Array<{
    id: string;
  }>;
  const ordered = [
    ...new Set([
      ...preferred.filter((id) => models.some((m) => m.id === id)),
      ...models.map((m) => m.id),
    ]),
  ];
  const stmt = db.prepare('UPDATE ai_model_config SET priority = ? WHERE id = ?');
  ordered.forEach((id, index) => stmt.run(index + 1, id));
}
