-- SQLite 基线结构：与 PostgreSQL 迁移 0001~0013 执行后的表与列一致。
-- 新库从这里建；本文件写定后不再修改，之后的结构变化写成新的编号文件（0002_…），
-- 执行器按 PRAGMA user_version 记录已执行到的编号。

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

-- 项目批次（项目的属性，只用于筛选与分析，不参与评审规则，不设停用）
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
CREATE TABLE IF NOT EXISTS rubric (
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
);
CREATE INDEX IF NOT EXISTS idx_rubric_code ON rubric (code, version DESC);

-- 评审种类（长期存在、可配置，绑定一个研发阶段；只停用不删除）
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

-- 跨项目评审（每个项目一个评审项，评审项即 activity.review_id 指向本表）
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

-- 评审编号计数（按年份，原子递增；编号不复用，废弃的评审不退号）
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
  total_score           REAL,                          -- 总分（含加分，封顶前）
  final_score           REAL,
  is_capped             INTEGER,
  overall_score_json    TEXT,                          -- 总体评分，出分时一次写入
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

-- 专家评分（提交时写入，出分前重新提交覆盖；不设草稿与退回）
CREATE TABLE IF NOT EXISTS review_submission (
  id                    TEXT PRIMARY KEY,
  execution_id          TEXT NOT NULL REFERENCES review_execution(id) ON DELETE RESTRICT,
  expert_id             TEXT NOT NULL REFERENCES sys_user(id),
  score_json            TEXT NOT NULL,
  overall_comment       TEXT NOT NULL DEFAULT '',
  submitted_at          TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (execution_id, expert_id)
);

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
);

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

-- 通用任务（一位承办人 + 若干项目），不设截止时间：催办在线下进行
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

-- 看板 AI 分析存档（只追加；成功生成的分析才保存）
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

-- 按外键查询的普通索引与评审项唯一约束
CREATE INDEX IF NOT EXISTS idx_project_batch ON project (batch_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_activity_review_project ON activity (review_id, project_id) WHERE review_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_exec_activity
  ON review_execution (activity_id, sequence_no, depth, created_at);
CREATE INDEX IF NOT EXISTS idx_review_rubric ON review (rubric_id);
