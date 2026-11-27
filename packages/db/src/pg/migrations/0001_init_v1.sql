-- foliover V1 PostgreSQL 16/17 Initial Migration (DOC-04-DB, 26 V1 tables)
-- Note: V3 tables (capability_asset, entity_link) are intentionally deferred per DOC-04 §3.5.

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
                              'TODO_START_ROUND', 'TODO_SCORE', 'SUBMISSION_RETURNED', 'EXPERT_REPLACED',
                              'TODO_COMPLETE', 'ROUND_COMPLETED', 'ROUND_VOIDED', 'NODE_COMPLETED',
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
-- Domain B: 流程模块 + 评审模块 (15 tables)
-- ============================================================

CREATE TABLE IF NOT EXISTS skill_package (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    package_code            VARCHAR(64) NOT NULL,
    package_type            VARCHAR(32) NOT NULL
                            CHECK (package_type IN ('SCORING_RUBRIC', 'AUDIT_POLICY')),
    name                    VARCHAR(128) NOT NULL,
    version                 VARCHAR(32) NOT NULL,
    status                  VARCHAR(16) NOT NULL DEFAULT 'DRAFT'
                            CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
    revision                INT NOT NULL DEFAULT 1,
    schema_json             JSONB NOT NULL,
    sop_markdown            TEXT NOT NULL DEFAULT '',
    change_summary          TEXT,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    published_by            UUID REFERENCES sys_user(id),
    published_at            TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (package_code, version)
);

CREATE INDEX IF NOT EXISTS idx_skill_active ON skill_package (package_type, package_code, status);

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

CREATE TABLE IF NOT EXISTS stage_review_binding (
    stage_code              VARCHAR(32) NOT NULL REFERENCES stage_definition(stage_code),
    package_code            VARCHAR(64) NOT NULL,
    sort_order              SMALLINT NOT NULL DEFAULT 1,
    PRIMARY KEY (stage_code, package_code)
);

CREATE TABLE IF NOT EXISTS project (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_code            VARCHAR(64) NOT NULL UNIQUE,
    name                    VARCHAR(255) NOT NULL,
    description             TEXT,
    dept_code               VARCHAR(64) NOT NULL,
    industry_code           VARCHAR(64) NOT NULL,
    owner_id                UUID NOT NULL REFERENCES sys_user(id),
    current_node_id         UUID,
    status                  VARCHAR(16) NOT NULL DEFAULT 'IN_PROGRESS'
                            CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'SUSPENDED')),
    visibility_scope        VARCHAR(24) NOT NULL DEFAULT 'PUBLIC_INTERNAL'
                            CHECK (visibility_scope IN ('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED')),
    meta_json               JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_dept_status ON project (dept_code, status);

CREATE TABLE IF NOT EXISTS project_member (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id              UUID NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
    user_id                 UUID NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
    project_role            VARCHAR(32) NOT NULL DEFAULT 'MEMBER'
                            CHECK (project_role IN ('OWNER', 'MEMBER')),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_member_user ON project_member (user_id);

CREATE TABLE IF NOT EXISTS project_node (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id              UUID NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
    stage_code              VARCHAR(32) NOT NULL REFERENCES stage_definition(stage_code),
    stage_name              VARCHAR(64) NOT NULL,
    stage_order             SMALLINT NOT NULL CHECK (stage_order >= 1),
    node_status             VARCHAR(16) NOT NULL DEFAULT 'NOT_STARTED'
                            CHECK (node_status IN ('NOT_STARTED', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED')),
    submitted_by            UUID REFERENCES sys_user(id),
    submitted_at            TIMESTAMPTZ,
    completed_at            TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, stage_code),
    UNIQUE (project_id, stage_order)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_project_current_node') THEN
    ALTER TABLE project
      ADD CONSTRAINT fk_project_current_node
      FOREIGN KEY (current_node_id) REFERENCES project_node(id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS review_task (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id              UUID NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
    node_id                 UUID NOT NULL REFERENCES project_node(id) ON DELETE RESTRICT,
    package_code            VARCHAR(64) NOT NULL,
    display_name            VARCHAR(128) NOT NULL,
    sort_order              SMALLINT NOT NULL DEFAULT 1,
    rubric_package_id       UUID REFERENCES skill_package(id),
    status                  VARCHAR(16) NOT NULL DEFAULT 'NOT_STARTED'
                            CHECK (status IN ('NOT_STARTED', 'WAITING', 'IN_REVIEW', 'FAILED', 'PASSED', 'TERMINATED')),
    current_round_id        UUID,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (node_id, package_code)
);

CREATE INDEX IF NOT EXISTS idx_review_task_project ON review_task (project_id, status);

CREATE TABLE IF NOT EXISTS review_round (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id                 UUID NOT NULL REFERENCES review_task(id) ON DELETE RESTRICT,
    round_no                INT NOT NULL CHECK (round_no >= 1),
    rubric_package_id       UUID NOT NULL REFERENCES skill_package(id),
    score_cap               NUMERIC(5, 2) NOT NULL CHECK (score_cap > 0 AND score_cap <= 100),
    pass_score              NUMERIC(5, 2) NOT NULL CHECK (pass_score > 0 AND pass_score <= 100),
    status                  VARCHAR(16) NOT NULL DEFAULT 'SCORING'
                            CHECK (status IN ('SCORING', 'COMPLETED', 'VOIDED')),
    submitted_expert_count  INT,
    avg_score               NUMERIC(5, 2),
    final_score             NUMERIC(5, 2),
    is_capped               BOOLEAN,
    is_passed               BOOLEAN,
    summary_comment         TEXT,
    completed_by            UUID REFERENCES sys_user(id),
    completed_at            TIMESTAMPTZ,
    void_reason             TEXT,
    voided_by               UUID REFERENCES sys_user(id),
    voided_at               TIMESTAMPTZ,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (status <> 'VOIDED' OR void_reason IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_round_no_active ON review_round (task_id, round_no) WHERE status <> 'VOIDED';
CREATE UNIQUE INDEX IF NOT EXISTS uq_round_one_scoring ON review_round (task_id) WHERE status = 'SCORING';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_review_task_current_round') THEN
    ALTER TABLE review_task
      ADD CONSTRAINT fk_review_task_current_round
      FOREIGN KEY (current_round_id) REFERENCES review_round(id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS review_round_expert (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_id                UUID NOT NULL REFERENCES review_round(id) ON DELETE RESTRICT,
    user_id                 UUID NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
    assign_mode             VARCHAR(16) NOT NULL CHECK (assign_mode IN ('MANUAL', 'SUGGESTED', 'REPLACEMENT')),
    status                  VARCHAR(16) NOT NULL DEFAULT 'ASSIGNED'
                            CHECK (status IN ('ASSIGNED', 'REPLACED')),
    replaced_by_user_id     UUID REFERENCES sys_user(id),
    replace_reason          TEXT,
    assigned_by             UUID NOT NULL REFERENCES sys_user(id),
    assigned_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (round_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_round_expert_user ON review_round_expert (user_id, status);

CREATE TABLE IF NOT EXISTS review_submission (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    round_id                UUID NOT NULL REFERENCES review_round(id) ON DELETE RESTRICT,
    reviewer_type           VARCHAR(16) NOT NULL DEFAULT 'HUMAN'
                            CHECK (reviewer_type IN ('HUMAN', 'AI_AGENT')),
    reviewer_id             UUID REFERENCES sys_user(id),
    agent_trace_id          UUID,
    status                  VARCHAR(16) NOT NULL DEFAULT 'DRAFT'
                            CHECK (status IN ('DRAFT', 'SUBMITTED', 'DISCARDED')),
    scores_json             JSONB NOT NULL DEFAULT '{"dimensions":[]}'::jsonb,
    total_score             NUMERIC(5, 2),
    overall_comment         TEXT NOT NULL DEFAULT '',
    evidence_refs           JSONB NOT NULL DEFAULT '[]'::jsonb,
    return_count            INT NOT NULL DEFAULT 0,
    last_return_reason      TEXT,
    submitted_at            TIMESTAMPTZ,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (reviewer_type <> 'HUMAN' OR reviewer_id IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_submission
    ON review_submission (round_id, reviewer_type, COALESCE(reviewer_id, '00000000-0000-0000-0000-000000000000'::uuid))
    WHERE status <> 'DISCARDED';
CREATE INDEX IF NOT EXISTS idx_submission_round_status ON review_submission (round_id, status);

CREATE TABLE IF NOT EXISTS review_score_item (
    id                      BIGSERIAL PRIMARY KEY,
    submission_id           UUID NOT NULL REFERENCES review_submission(id) ON DELETE CASCADE,
    round_id                UUID NOT NULL REFERENCES review_round(id) ON DELETE RESTRICT,
    project_id              UUID NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
    rubric_package_id       UUID NOT NULL REFERENCES skill_package(id),
    reviewer_type           VARCHAR(16) NOT NULL,
    dimension_id            VARCHAR(64) NOT NULL,
    item_id                 VARCHAR(64) NOT NULL,
    category_tag            VARCHAR(64),
    score                   NUMERIC(5, 2) NOT NULL,
    max_score               NUMERIC(5, 2) NOT NULL,
    item_comment            TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_score_item_analytics ON review_score_item (category_tag, project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_score_item_round ON review_score_item (round_id, reviewer_type);

CREATE TABLE IF NOT EXISTS artifact (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id              UUID NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
    file_name               VARCHAR(255) NOT NULL,
    file_ext                VARCHAR(16) NOT NULL,
    mime_type               VARCHAR(128) NOT NULL,
    file_size_bytes         BIGINT NOT NULL,
    file_hash               CHAR(64) NOT NULL,
    storage_uri             TEXT NOT NULL,
    preview_pdf_uri         TEXT,
    parsed_markdown_uri     TEXT,
    parse_status            VARCHAR(16) NOT NULL DEFAULT 'NOT_REQUIRED'
                            CHECK (parse_status IN ('NOT_REQUIRED', 'PENDING', 'PARSED', 'FAILED')),
    uploaded_by             UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_artifact_project ON artifact (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_artifact_hash ON artifact (file_hash);

CREATE TABLE IF NOT EXISTS review_round_artifact (
    round_id                UUID NOT NULL REFERENCES review_round(id) ON DELETE RESTRICT,
    artifact_id             UUID NOT NULL REFERENCES artifact(id) ON DELETE RESTRICT,
    PRIMARY KEY (round_id, artifact_id)
);

CREATE INDEX IF NOT EXISTS idx_round_artifact_artifact ON review_round_artifact (artifact_id);

CREATE TABLE IF NOT EXISTS async_job (
    id                      BIGSERIAL PRIMARY KEY,
    job_type                VARCHAR(64) NOT NULL,
    payload_json            JSONB NOT NULL,
    status                  VARCHAR(16) NOT NULL DEFAULT 'PENDING'
                            CHECK (status IN ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED')),
    attempts                INT NOT NULL DEFAULT 0,
    max_attempts            INT NOT NULL DEFAULT 3,
    run_after               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_at               TIMESTAMPTZ,
    locked_by               VARCHAR(64),
    heartbeat_at            TIMESTAMPTZ,
    result_json             JSONB,
    last_error              TEXT,
    created_by              UUID REFERENCES sys_user(id) ON DELETE SET NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_async_job_dequeue ON async_job (status, run_after, id) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS domain_event_outbox (
    id                      BIGSERIAL PRIMARY KEY,
    event_type              VARCHAR(64) NOT NULL,
    aggregate_type          VARCHAR(64) NOT NULL,
    aggregate_id            UUID NOT NULL,
    payload_json            JSONB NOT NULL,
    processed_at            TIMESTAMPTZ,
    attempts                INT NOT NULL DEFAULT 0,
    last_error              TEXT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_outbox_unprocessed ON domain_event_outbox (id) WHERE processed_at IS NULL;

-- ============================================================
-- Domain C: Agent Harness 工程底座 (3 tables)
-- ============================================================

CREATE TABLE IF NOT EXISTS agent_run_trace (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trace_id                VARCHAR(64) NOT NULL,
    agent_type              VARCHAR(64) NOT NULL,
    business_ref_id         UUID,
    triggered_by            UUID REFERENCES sys_user(id),
    model_config_id         UUID REFERENCES ai_model_config(id) ON DELETE SET NULL,
    model_name              VARCHAR(128) NOT NULL,
    skill_package_id        UUID REFERENCES skill_package(id),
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

CREATE TABLE IF NOT EXISTS agent_eval_case (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_type              VARCHAR(64) NOT NULL,
    case_name               VARCHAR(255) NOT NULL,
    source_trace_id         UUID REFERENCES agent_run_trace(id) ON DELETE SET NULL,
    input_payload           JSONB NOT NULL,
    expected_output         JSONB NOT NULL,
    eval_criteria_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_eval_run (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_type              VARCHAR(64) NOT NULL,
    target_model_config_id  UUID REFERENCES ai_model_config(id) ON DELETE SET NULL,
    target_model_name       VARCHAR(128) NOT NULL,
    target_skill_id         UUID REFERENCES skill_package(id),
    total_cases             INT NOT NULL,
    passed_cases            INT NOT NULL,
    metrics_json            JSONB NOT NULL,
    case_results_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
    triggered_by            UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
