-- foliover v5.3 PostgreSQL 17 Initial Migration (DOC-04-DB, 19 tables)
-- Note: Future capability/ontology tables (capability_asset, entity_link) remain deferred.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================================
-- Domain A: 基础支撑、模型管理与双层权限 (8 tables)
-- ============================================================

CREATE TABLE IF NOT EXISTS sys_user (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username                VARCHAR(64) NOT NULL UNIQUE,
    password_hash           TEXT NOT NULL,
    display_name            VARCHAR(64) NOT NULL,
    emp_no                  VARCHAR(32),
    dept_code               VARCHAR(64) NOT NULL,
    industry_code           VARCHAR(64) NOT NULL,
    is_expert               BOOLEAN NOT NULL DEFAULT FALSE,
    platform_role           VARCHAR(24) NOT NULL DEFAULT 'USER'
                            CHECK (platform_role IN ('SYS_ADMIN', 'BIZ_ADMIN', 'USER')),
    status                  VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'DISABLED')),
    failed_login_attempts   INT NOT NULL DEFAULT 0,
    locked_until            TIMESTAMPTZ,
    must_change_pwd         BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at           TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sys_user_dept ON sys_user (dept_code, status);
CREATE INDEX IF NOT EXISTS idx_sys_user_expert ON sys_user (industry_code) WHERE is_expert AND status = 'ACTIVE';

CREATE TABLE IF NOT EXISTS sys_session (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                 UUID NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    token_hash              CHAR(64) NOT NULL UNIQUE,
    ip_address              VARCHAR(64),
    user_agent              VARCHAR(255),
    expires_at              TIMESTAMPTZ NOT NULL,
    revoked_at              TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sys_session_user_exp ON sys_session (user_id, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS sys_config (
    config_key              VARCHAR(128) PRIMARY KEY,
    config_value            JSONB NOT NULL,
    description             VARCHAR(255),
    updated_by              UUID REFERENCES sys_user(id),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sys_dict (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dict_type               VARCHAR(64) NOT NULL,
    dict_code               VARCHAR(64) NOT NULL,
    dict_label              VARCHAR(128) NOT NULL,
    sort_order              INT NOT NULL DEFAULT 0,
    extra_json              JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (dict_type, dict_code)
);

CREATE TABLE IF NOT EXISTS sys_notification (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_id            UUID NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    category                VARCHAR(32) NOT NULL
                            CHECK (category IN (
                              'TODO_START_EXECUTION', 'TODO_SCORE', 'SUBMISSION_RETURNED', 'EXPERT_REPLACED',
                              'TODO_COMPLETE', 'EXECUTION_COMPLETED', 'EXECUTION_REVOKED',
                              'TODO_START_ROUND', 'ROUND_COMPLETED', 'ROUND_VOIDED', 'NODE_COMPLETED',
                              'PROJECT_SUSPENDED', 'PROJECT_RESUMED', 'SYSTEM'
                            )),
    title                   VARCHAR(255) NOT NULL,
    content                 TEXT,
    target_url              VARCHAR(512),
    ref_entity_id           UUID,
    is_read                 BOOLEAN NOT NULL DEFAULT FALSE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_inbox ON sys_notification (recipient_id, is_read, created_at DESC);

CREATE TABLE IF NOT EXISTS business_audit_log (
    id                      BIGSERIAL PRIMARY KEY,
    trace_id                VARCHAR(64) NOT NULL,
    actor_id                UUID REFERENCES sys_user(id),
    actor_role              VARCHAR(24) NOT NULL,
    action                  VARCHAR(64) NOT NULL,
    target_type             VARCHAR(64) NOT NULL,
    target_id               VARCHAR(128) NOT NULL,
    reason                  TEXT,
    diff_snapshot           JSONB NOT NULL DEFAULT '{}'::jsonb,
    client_ip               VARCHAR(64),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_target ON business_audit_log (target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON business_audit_log (actor_id, created_at DESC);

CREATE OR REPLACE FUNCTION foliover_abort_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'business_audit_log is strictly append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_no_update ON business_audit_log;
CREATE TRIGGER trg_audit_no_update
  BEFORE UPDATE ON business_audit_log
  FOR EACH ROW EXECUTE FUNCTION foliover_abort_audit_mutation();

DROP TRIGGER IF EXISTS trg_audit_no_delete ON business_audit_log;
CREATE TRIGGER trg_audit_no_delete
  BEFORE DELETE ON business_audit_log
  FOR EACH ROW EXECUTE FUNCTION foliover_abort_audit_mutation();

CREATE TABLE IF NOT EXISTS ai_model_config (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    display_name            VARCHAR(128) NOT NULL,
    provider_type           VARCHAR(32) NOT NULL DEFAULT 'OPENAI_COMPATIBLE'
                            CHECK (provider_type IN ('OPENAI_COMPATIBLE')),
    capability_type         VARCHAR(24) NOT NULL DEFAULT 'CHAT'
                            CHECK (capability_type IN ('CHAT', 'VISION', 'EMBEDDING')),
    base_url                VARCHAR(512) NOT NULL,
    api_key_encrypted       TEXT NOT NULL,
    api_key_mask            VARCHAR(32) NOT NULL,
    model_name              VARCHAR(128) NOT NULL,
    default_params_json     JSONB NOT NULL DEFAULT '{"temperature": 0.1, "max_tokens": 8192}'::jsonb,
    timeout_ms              INT NOT NULL DEFAULT 60000,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    last_tested_at          TIMESTAMPTZ,
    last_test_status        VARCHAR(16) CHECK (last_test_status IN ('OK', 'FAILED')),
    last_test_latency_ms    INT,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    updated_by              UUID REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_agent_route (
    agent_type              VARCHAR(64) PRIMARY KEY,
    description             VARCHAR(255) NOT NULL,
    primary_model_id        UUID REFERENCES ai_model_config(id) ON DELETE SET NULL,
    fallback_model_id       UUID REFERENCES ai_model_config(id) ON DELETE SET NULL,
    updated_by              UUID REFERENCES sys_user(id),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================
-- Domain B: 极简业务骨架 (4 tables)
-- ============================================================

CREATE TABLE IF NOT EXISTS stage_definition (
    stage_code              VARCHAR(32) PRIMARY KEY,
    name                    VARCHAR(64) NOT NULL,
    sort_order              SMALLINT NOT NULL,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    revision                INT NOT NULL DEFAULT 1,
    updated_by              UUID REFERENCES sys_user(id),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_stage_def_order ON stage_definition (sort_order) WHERE is_active;

CREATE TABLE IF NOT EXISTS project (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_code            VARCHAR(64) NOT NULL UNIQUE,
    name                    VARCHAR(255) NOT NULL,
    description             TEXT,
    dept_code               VARCHAR(64) NOT NULL,
    industry_code           VARCHAR(64) NOT NULL,
    owner_id                UUID NOT NULL REFERENCES sys_user(id),
    current_stage_code      VARCHAR(32) REFERENCES stage_definition(stage_code),
    status                  VARCHAR(16) NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'COMPLETED', 'ARCHIVED')),
    visibility_scope        VARCHAR(24) NOT NULL DEFAULT 'PUBLIC_INTERNAL'
                            CHECK (visibility_scope IN ('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED')),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_dept_status ON project (dept_code, status);

CREATE TABLE IF NOT EXISTS project_member (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id              UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    user_id                 UUID NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
    project_role            VARCHAR(32) NOT NULL DEFAULT 'MEMBER'
                            CHECK (project_role IN ('OWNER', 'MEMBER')),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_member_user ON project_member (user_id);

CREATE TABLE IF NOT EXISTS activity (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id              UUID NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
    activity_type           VARCHAR(24) NOT NULL DEFAULT 'REVIEW'
                            CHECK (activity_type IN ('REVIEW', 'MONTHLY_AUDIT', 'CHECKPOINT')),
    stage_code              VARCHAR(32) NOT NULL REFERENCES stage_definition(stage_code),
    stage_name              VARCHAR(64) NOT NULL,
    stage_order             SMALLINT NOT NULL,
    title                   VARCHAR(255) NOT NULL,
    description             TEXT,
    sort_order              INT NOT NULL DEFAULT 1,
    depends_on_activity_id  UUID REFERENCES activity(id),
    materials_json          JSONB NOT NULL DEFAULT '[]'::jsonb,
    status                  VARCHAR(24) NOT NULL DEFAULT 'PENDING'
                            CHECK (status IN ('PENDING', 'IN_PROGRESS', 'PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL', 'CLOSED')),
    current_execution_id    UUID,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_activity_project_stage ON activity (project_id, stage_order, sort_order);

-- ============================================================
-- Domain C: 评分体系、分支链表执行与 AI 编译追踪 (7 tables)
-- ============================================================

CREATE TABLE IF NOT EXISTS rubric (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code                    VARCHAR(64) NOT NULL,
    name                    VARCHAR(128) NOT NULL,
    version                 VARCHAR(32) NOT NULL DEFAULT '1.0',
    status                  VARCHAR(16) NOT NULL DEFAULT 'DRAFT'
                            CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
    source_type             VARCHAR(24) NOT NULL DEFAULT 'MANUAL'
                            CHECK (source_type IN ('MANUAL', 'EXCEL_AI_COMPILED', 'CLONE')),
    source_meta_json        JSONB NOT NULL DEFAULT '{}'::jsonb,
    revision                INT NOT NULL DEFAULT 1,
    schema_json             JSONB NOT NULL,
    sop_markdown            TEXT NOT NULL DEFAULT '',
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    published_by            UUID REFERENCES sys_user(id),
    published_at            TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (code, version)
);

CREATE INDEX IF NOT EXISTS idx_rubric_status ON rubric (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS review_activity_spec (
    activity_id             UUID PRIMARY KEY REFERENCES activity(id) ON DELETE CASCADE,
    rubric_id               UUID REFERENCES rubric(id),
    allow_retry             BOOLEAN NOT NULL DEFAULT TRUE,
    max_attempts            INT,
    retry_score_caps_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS review_execution (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    activity_id             UUID NOT NULL REFERENCES activity(id) ON DELETE RESTRICT,
    parent_execution_id     UUID REFERENCES review_execution(id),
    depth                   INT NOT NULL CHECK (depth >= 1),
    sequence_no             INT NOT NULL CHECK (sequence_no >= 1),
    lifecycle_status        VARCHAR(16) NOT NULL DEFAULT 'PREPARING'
                            CHECK (lifecycle_status IN ('PREPARING', 'SCORING', 'COMPLETED')),
    outcome                 VARCHAR(24)
                            CHECK (outcome IS NULL OR outcome IN ('PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL')),
    is_revoked              BOOLEAN NOT NULL DEFAULT FALSE,
    revoke_reason           TEXT,
    revoked_by              UUID REFERENCES sys_user(id),
    revoked_at              TIMESTAMPTZ,
    rubric_id               UUID REFERENCES rubric(id),
    rubric_snapshot_json    JSONB NOT NULL,
    sop_snapshot            TEXT NOT NULL DEFAULT '',
    materials_snapshot_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    score_cap               NUMERIC(6, 2),
    submitted_expert_count  INT,
    avg_score               NUMERIC(6, 2),
    final_score             NUMERIC(6, 2),
    is_capped               BOOLEAN,
    result_summary_json     JSONB,
    summary_comment         TEXT,
    completed_by            UUID REFERENCES sys_user(id),
    completed_at            TIMESTAMPTZ,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK ((NOT is_revoked) OR (lifecycle_status = 'COMPLETED' AND revoke_reason IS NOT NULL)),
    CHECK (lifecycle_status <> 'COMPLETED' OR outcome IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_active_root
    ON review_execution (activity_id)
    WHERE parent_execution_id IS NULL AND is_revoked = FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_active_child
    ON review_execution (activity_id, parent_execution_id)
    WHERE parent_execution_id IS NOT NULL AND is_revoked = FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_in_flight
    ON review_execution (activity_id)
    WHERE lifecycle_status IN ('PREPARING', 'SCORING');

CREATE TABLE IF NOT EXISTS review_execution_expert (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    execution_id            UUID NOT NULL REFERENCES review_execution(id) ON DELETE RESTRICT,
    user_id                 UUID NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
    assign_mode             VARCHAR(16) NOT NULL
                            CHECK (assign_mode IN ('MANUAL', 'SUGGESTED', 'CARRY_OVER', 'REPLACEMENT')),
    status                  VARCHAR(16) NOT NULL DEFAULT 'ASSIGNED'
                            CHECK (status IN ('ASSIGNED', 'REPLACED')),
    replaced_by_user_id     UUID REFERENCES sys_user(id),
    replace_reason          TEXT,
    assigned_by             UUID NOT NULL REFERENCES sys_user(id),
    assigned_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (execution_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_exec_expert_user ON review_execution_expert (user_id, status);

CREATE TABLE IF NOT EXISTS review_submission (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    execution_id            UUID NOT NULL REFERENCES review_execution(id) ON DELETE RESTRICT,
    expert_id               UUID NOT NULL REFERENCES sys_user(id),
    status                  VARCHAR(16) NOT NULL DEFAULT 'DRAFT'
                            CHECK (status IN ('DRAFT', 'SUBMITTED', 'DISCARDED')),
    responses_json          JSONB NOT NULL DEFAULT '{"items":[]}'::jsonb,
    computed_total_score    NUMERIC(6, 2),
    overall_comment         TEXT NOT NULL DEFAULT '',
    return_count            INT NOT NULL DEFAULT 0,
    last_return_reason      TEXT,
    submitted_at            TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (execution_id, expert_id)
);

CREATE INDEX IF NOT EXISTS idx_exec_submission_status ON review_submission (execution_id, status);

CREATE TABLE IF NOT EXISTS review_submission_item (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    submission_id           UUID NOT NULL REFERENCES review_submission(id) ON DELETE CASCADE,
    execution_id            UUID NOT NULL REFERENCES review_execution(id) ON DELETE CASCADE,
    item_id                 VARCHAR(64) NOT NULL,
    item_type               VARCHAR(16) NOT NULL CHECK (item_type IN ('SCORE', 'PASS_FAIL', 'THRESHOLD', 'TEXT')),
    category_tag            VARCHAR(64),
    score_value             NUMERIC(6, 2),
    bool_value              BOOLEAN,
    metric_value            NUMERIC(12, 4),
    comment                 TEXT NOT NULL DEFAULT '',
    UNIQUE (submission_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_exec_sub_item_exec ON review_submission_item (execution_id, item_type);

CREATE TABLE IF NOT EXISTS agent_run_trace (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trace_id                VARCHAR(64) NOT NULL,
    agent_type              VARCHAR(64) NOT NULL,
    business_ref_id         UUID,
    triggered_by            UUID REFERENCES sys_user(id),
    model_config_id         UUID REFERENCES ai_model_config(id) ON DELETE SET NULL,
    model_name              VARCHAR(128) NOT NULL,
    skill_package_id        UUID,
    ontology_version        VARCHAR(32),
    status                  VARCHAR(24) NOT NULL
                            CHECK (status IN ('RUNNING', 'SUCCEEDED', 'DEGRADED', 'FAILED')),
    input_snapshot          JSONB NOT NULL,
    steps_json              JSONB NOT NULL DEFAULT '[]'::jsonb,
    output_json             JSONB,
    retry_count             INT NOT NULL DEFAULT 0,
    prompt_tokens           INT NOT NULL DEFAULT 0,
    completion_tokens       INT NOT NULL DEFAULT 0,
    latency_ms              INT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_trace_lookup ON agent_run_trace (agent_type, business_ref_id, created_at DESC);
