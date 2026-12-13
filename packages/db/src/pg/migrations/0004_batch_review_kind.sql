-- v6 第 2 步：项目批次（项目的属性，只用于筛选与分析，不设停用）、评审种类（绑定研发阶段、带出默认评分体系与再评约定），
-- 以及项目状态改由研发阶段评审通过推出：阶段带「项目状态」名称，项目不再保存手工状态。
CREATE TABLE IF NOT EXISTS project_batch (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_code              VARCHAR(32) NOT NULL UNIQUE,
    name                    VARCHAR(64) NOT NULL,
    description             TEXT,
    sort_order              SMALLINT NOT NULL DEFAULT 1,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE project ADD COLUMN IF NOT EXISTS batch_id UUID REFERENCES project_batch(id);
CREATE INDEX IF NOT EXISTS idx_project_batch ON project (batch_id);

ALTER TABLE stage_definition ADD COLUMN IF NOT EXISTS project_status_label VARCHAR(20);
DROP INDEX IF EXISTS idx_project_dept_status;
ALTER TABLE project DROP COLUMN IF EXISTS status;
CREATE INDEX IF NOT EXISTS idx_project_dept ON project (dept_code);

CREATE TABLE IF NOT EXISTS review_kind (
    kind_code                 VARCHAR(32) PRIMARY KEY,
    name                      VARCHAR(64) NOT NULL,
    stage_code                VARCHAR(32) NOT NULL REFERENCES stage_definition(stage_code),
    default_rubric_id         UUID REFERENCES rubric(id),
    default_retry_policy_json JSONB NOT NULL DEFAULT '{"allowRetry":true,"maxAttempts":3}'::jsonb,
    allow_late_join           BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order                SMALLINT NOT NULL DEFAULT 1,
    is_active                 BOOLEAN NOT NULL DEFAULT TRUE,
    revision                  INTEGER NOT NULL DEFAULT 1,
    updated_by                UUID REFERENCES sys_user(id),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
