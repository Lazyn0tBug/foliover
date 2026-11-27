import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DbClient = DatabaseSync;

export function openDatabase(dbPath?: string): DbClient {
  const target = dbPath ?? process.env.DB_PATH ?? path.resolve(process.cwd(), 'data', 'foliover.sqlite');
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
        'TODO_START_ROUND', 'TODO_SCORE', 'SUBMISSION_RETURNED', 'EXPERT_REPLACED',
        'TODO_COMPLETE', 'ROUND_COMPLETED', 'ROUND_VOIDED', 'NODE_COMPLETED',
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

    -- Domain B: 流程模块 + 评审模块 (15 tables)
    CREATE TABLE IF NOT EXISTS skill_package (
      id                    TEXT PRIMARY KEY,
      package_code          TEXT NOT NULL,
      package_type          TEXT NOT NULL CHECK (package_type IN ('SCORING_RUBRIC', 'AUDIT_POLICY')),
      name                  TEXT NOT NULL,
      version               TEXT NOT NULL,
      status                TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
      revision              INTEGER NOT NULL DEFAULT 1,
      schema_json           TEXT NOT NULL,
      sop_markdown          TEXT NOT NULL DEFAULT '',
      change_summary        TEXT,
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      published_by          TEXT REFERENCES sys_user(id),
      published_at          TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (package_code, version)
    );
    CREATE INDEX IF NOT EXISTS idx_skill_active ON skill_package (package_type, package_code, status);

    CREATE TABLE IF NOT EXISTS stage_definition (
      stage_code            TEXT PRIMARY KEY,
      name                  TEXT NOT NULL,
      sort_order            INTEGER NOT NULL,
      is_active             INTEGER NOT NULL DEFAULT 1,
      revision              INTEGER NOT NULL DEFAULT 1,
      updated_by            TEXT REFERENCES sys_user(id),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_def_order ON stage_definition (sort_order) WHERE is_active = 1;

    CREATE TABLE IF NOT EXISTS stage_review_binding (
      stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
      package_code          TEXT NOT NULL,
      sort_order            INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (stage_code, package_code)
    );

    CREATE TABLE IF NOT EXISTS project (
      id                    TEXT PRIMARY KEY,
      project_code          TEXT NOT NULL UNIQUE,
      name                  TEXT NOT NULL,
      description           TEXT,
      dept_code             TEXT NOT NULL,
      industry_code         TEXT NOT NULL,
      owner_id              TEXT NOT NULL REFERENCES sys_user(id),
      current_node_id       TEXT,
      status                TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'SUSPENDED')),
      visibility_scope      TEXT NOT NULL DEFAULT 'PUBLIC_INTERNAL' CHECK (visibility_scope IN ('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED')),
      meta_json             TEXT NOT NULL DEFAULT '{}',
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_project_dept_status ON project (dept_code, status);

    CREATE TABLE IF NOT EXISTS project_member (
      id                    TEXT PRIMARY KEY,
      project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
      user_id               TEXT NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
      project_role          TEXT NOT NULL DEFAULT 'MEMBER' CHECK (project_role IN ('OWNER', 'MEMBER')),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (project_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_project_member_user ON project_member (user_id);

    CREATE TABLE IF NOT EXISTS project_node (
      id                    TEXT PRIMARY KEY,
      project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
      stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
      stage_name            TEXT NOT NULL,
      stage_order           INTEGER NOT NULL CHECK (stage_order >= 1),
      node_status           TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (node_status IN ('NOT_STARTED', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED')),
      submitted_by          TEXT REFERENCES sys_user(id),
      submitted_at          TEXT,
      completed_at          TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (project_id, stage_code),
      UNIQUE (project_id, stage_order)
    );

    CREATE TABLE IF NOT EXISTS review_task (
      id                    TEXT PRIMARY KEY,
      project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
      node_id               TEXT NOT NULL REFERENCES project_node(id) ON DELETE RESTRICT,
      package_code          TEXT NOT NULL,
      display_name          TEXT NOT NULL,
      sort_order            INTEGER NOT NULL DEFAULT 1,
      rubric_package_id     TEXT REFERENCES skill_package(id),
      status                TEXT NOT NULL DEFAULT 'NOT_STARTED' CHECK (status IN ('NOT_STARTED', 'WAITING', 'IN_REVIEW', 'FAILED', 'PASSED', 'TERMINATED')),
      current_round_id      TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (node_id, package_code)
    );
    CREATE INDEX IF NOT EXISTS idx_review_task_project ON review_task (project_id, status);

    CREATE TABLE IF NOT EXISTS review_round (
      id                     TEXT PRIMARY KEY,
      task_id                TEXT NOT NULL REFERENCES review_task(id) ON DELETE RESTRICT,
      round_no               INTEGER NOT NULL CHECK (round_no >= 1),
      rubric_package_id      TEXT NOT NULL REFERENCES skill_package(id),
      score_cap              REAL NOT NULL CHECK (score_cap > 0 AND score_cap <= 100),
      pass_score             REAL NOT NULL CHECK (pass_score > 0 AND pass_score <= 100),
      status                 TEXT NOT NULL DEFAULT 'SCORING' CHECK (status IN ('SCORING', 'COMPLETED', 'VOIDED')),
      submitted_expert_count INTEGER,
      avg_score              REAL,
      final_score            REAL,
      is_capped              INTEGER,
      is_passed              INTEGER,
      summary_comment        TEXT,
      completed_by           TEXT REFERENCES sys_user(id),
      completed_at           TEXT,
      void_reason            TEXT,
      voided_by              TEXT REFERENCES sys_user(id),
      voided_at              TEXT,
      created_by             TEXT NOT NULL REFERENCES sys_user(id),
      created_at             TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at             TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (status <> 'VOIDED' OR void_reason IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_round_no_active ON review_round (task_id, round_no) WHERE status <> 'VOIDED';
    CREATE UNIQUE INDEX IF NOT EXISTS uq_round_one_scoring ON review_round (task_id) WHERE status = 'SCORING';

    CREATE TABLE IF NOT EXISTS review_round_expert (
      id                    TEXT PRIMARY KEY,
      round_id              TEXT NOT NULL REFERENCES review_round(id) ON DELETE RESTRICT,
      user_id               TEXT NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
      assign_mode           TEXT NOT NULL CHECK (assign_mode IN ('MANUAL', 'SUGGESTED', 'REPLACEMENT')),
      status                TEXT NOT NULL DEFAULT 'ASSIGNED' CHECK (status IN ('ASSIGNED', 'REPLACED')),
      replaced_by_user_id   TEXT REFERENCES sys_user(id),
      replace_reason        TEXT,
      assigned_by           TEXT NOT NULL REFERENCES sys_user(id),
      assigned_at           TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (round_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_round_expert_user ON review_round_expert (user_id, status);

    CREATE TABLE IF NOT EXISTS review_submission (
      id                    TEXT PRIMARY KEY,
      round_id              TEXT NOT NULL REFERENCES review_round(id) ON DELETE RESTRICT,
      reviewer_type         TEXT NOT NULL DEFAULT 'HUMAN' CHECK (reviewer_type IN ('HUMAN', 'AI_AGENT')),
      reviewer_id           TEXT REFERENCES sys_user(id),
      agent_trace_id        TEXT,
      status                TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'DISCARDED')),
      scores_json           TEXT NOT NULL DEFAULT '{"dimensions":[]}',
      total_score           REAL,
      overall_comment       TEXT NOT NULL DEFAULT '',
      evidence_refs         TEXT NOT NULL DEFAULT '[]',
      return_count          INTEGER NOT NULL DEFAULT 0,
      last_return_reason    TEXT,
      submitted_at          TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK (reviewer_type <> 'HUMAN' OR reviewer_id IS NOT NULL)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_active_submission
      ON review_submission (round_id, reviewer_type, COALESCE(reviewer_id, '00000000-0000-0000-0000-000000000000'))
      WHERE status <> 'DISCARDED';
    CREATE INDEX IF NOT EXISTS idx_submission_round_status ON review_submission (round_id, status);

    CREATE TABLE IF NOT EXISTS review_score_item (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      submission_id         TEXT NOT NULL REFERENCES review_submission(id) ON DELETE CASCADE,
      round_id              TEXT NOT NULL REFERENCES review_round(id) ON DELETE RESTRICT,
      project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
      rubric_package_id     TEXT NOT NULL REFERENCES skill_package(id),
      reviewer_type         TEXT NOT NULL,
      dimension_id          TEXT NOT NULL,
      item_id               TEXT NOT NULL,
      category_tag          TEXT,
      score                 REAL NOT NULL,
      max_score             REAL NOT NULL,
      item_comment          TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_score_item_analytics ON review_score_item (category_tag, project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_score_item_round ON review_score_item (round_id, reviewer_type);

    CREATE TABLE IF NOT EXISTS artifact (
      id                    TEXT PRIMARY KEY,
      project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
      file_name             TEXT NOT NULL,
      file_ext              TEXT NOT NULL,
      mime_type             TEXT NOT NULL,
      file_size_bytes       INTEGER NOT NULL,
      file_hash             TEXT NOT NULL,
      storage_uri           TEXT NOT NULL,
      preview_pdf_uri       TEXT,
      parsed_markdown_uri   TEXT,
      parse_status          TEXT NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (parse_status IN ('NOT_REQUIRED', 'PENDING', 'PARSED', 'FAILED')),
      uploaded_by           TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_artifact_project ON artifact (project_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_artifact_hash ON artifact (file_hash);

    CREATE TABLE IF NOT EXISTS review_round_artifact (
      round_id              TEXT NOT NULL REFERENCES review_round(id) ON DELETE RESTRICT,
      artifact_id           TEXT NOT NULL REFERENCES artifact(id) ON DELETE RESTRICT,
      PRIMARY KEY (round_id, artifact_id)
    );
    CREATE INDEX IF NOT EXISTS idx_round_artifact_artifact ON review_round_artifact (artifact_id);

    CREATE TABLE IF NOT EXISTS async_job (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      job_type              TEXT NOT NULL,
      payload_json          TEXT NOT NULL,
      status                TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED')),
      attempts              INTEGER NOT NULL DEFAULT 0,
      max_attempts          INTEGER NOT NULL DEFAULT 3,
      run_after             TEXT NOT NULL DEFAULT (datetime('now')),
      locked_at             TEXT,
      locked_by             TEXT,
      heartbeat_at          TEXT,
      result_json           TEXT,
      last_error            TEXT,
      created_by            TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_async_job_dequeue ON async_job (status, run_after, id) WHERE status = 'PENDING';

    CREATE TABLE IF NOT EXISTS domain_event_outbox (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type            TEXT NOT NULL,
      aggregate_type        TEXT NOT NULL,
      aggregate_id          TEXT NOT NULL,
      payload_json          TEXT NOT NULL,
      processed_at          TEXT,
      attempts              INTEGER NOT NULL DEFAULT 0,
      last_error            TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_unprocessed ON domain_event_outbox (id) WHERE processed_at IS NULL;

    -- Domain C: Agent Harness 工程底座 (3 tables)
    CREATE TABLE IF NOT EXISTS agent_run_trace (
      id                    TEXT PRIMARY KEY,
      trace_id              TEXT NOT NULL,
      agent_type            TEXT NOT NULL,
      business_ref_id       TEXT,
      triggered_by          TEXT REFERENCES sys_user(id),
      model_config_id       TEXT REFERENCES ai_model_config(id) ON DELETE SET NULL,
      model_name            TEXT NOT NULL,
      skill_package_id      TEXT REFERENCES skill_package(id),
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

    CREATE TABLE IF NOT EXISTS agent_eval_case (
      id                    TEXT PRIMARY KEY,
      agent_type            TEXT NOT NULL,
      case_name             TEXT NOT NULL,
      source_trace_id       TEXT REFERENCES agent_run_trace(id) ON DELETE SET NULL,
      input_payload         TEXT NOT NULL,
      expected_output       TEXT NOT NULL,
      eval_criteria_json    TEXT NOT NULL DEFAULT '{}',
      is_active             INTEGER NOT NULL DEFAULT 1,
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS agent_eval_run (
      id                    TEXT PRIMARY KEY,
      agent_type            TEXT NOT NULL,
      target_model_config_id TEXT REFERENCES ai_model_config(id) ON DELETE SET NULL,
      target_model_name     TEXT NOT NULL,
      target_skill_id       TEXT REFERENCES skill_package(id),
      total_cases           INTEGER NOT NULL,
      passed_cases          INTEGER NOT NULL,
      metrics_json          TEXT NOT NULL,
      case_results_json     TEXT NOT NULL DEFAULT '[]',
      triggered_by          TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}
