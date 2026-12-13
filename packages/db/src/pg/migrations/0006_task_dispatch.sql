-- v6 第 4 步：通用任务与分派。一个任务 = 一位承办人 + 若干项目；评审项的参与专家取自包含该项目的任务。
-- 任务不设截止时间（催办在线下进行）；评审记住最近一次分派参数，供中途加入项目后重新分派时带出。
CREATE TABLE IF NOT EXISTS task (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_type               VARCHAR(16) NOT NULL CHECK (task_type IN ('REVIEW')),
    title                   VARCHAR(128) NOT NULL,
    assignee_id             UUID NOT NULL REFERENCES sys_user(id) ON DELETE RESTRICT,
    assignee_role           VARCHAR(16) NOT NULL DEFAULT 'EXPERT',
    source_type             VARCHAR(16) NOT NULL CHECK (source_type IN ('REVIEW')),
    source_id               UUID NOT NULL,
    status                  VARCHAR(16) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'DONE', 'CANCELLED')),
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_task_source ON task (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_task_owner ON task (assignee_id, status);

CREATE TABLE IF NOT EXISTS task_project (
    task_id                 UUID NOT NULL REFERENCES task(id) ON DELETE CASCADE,
    project_id              UUID NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
    sort_order              INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (task_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_task_project_project ON task_project (project_id);

ALTER TABLE review ADD COLUMN IF NOT EXISTS dispatch_params_json JSONB;

-- 专家安排方式增加 'TASK'（首次开评时从任务带入）。0001 的列约束未命名，PG 默认命名为 表_列_check。
ALTER TABLE review_execution_expert DROP CONSTRAINT IF EXISTS review_execution_expert_assign_mode_check;
ALTER TABLE review_execution_expert ADD CONSTRAINT review_execution_expert_assign_mode_check
    CHECK (assign_mode IN ('MANUAL', 'SUGGESTED', 'CARRY_OVER', 'REPLACEMENT', 'TASK'));
