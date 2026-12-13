-- v6 第 3 步：跨项目评审。一次评审属于一个评审种类与研发阶段，评分体系与再评约定只在评审层设置；
-- 每个项目在评审内有一个评审项（activity.review_id 指向评审），评审项只能经评审创建。
CREATE TABLE IF NOT EXISTS review (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_code             VARCHAR(32) NOT NULL UNIQUE,
    title                   VARCHAR(128) NOT NULL,
    kind_code               VARCHAR(32) NOT NULL REFERENCES review_kind(kind_code),
    stage_code              VARCHAR(32) NOT NULL REFERENCES stage_definition(stage_code),
    rubric_id               UUID REFERENCES rubric(id),
    retry_policy_json       JSONB NOT NULL,
    materials_json          JSONB NOT NULL DEFAULT '[]'::jsonb,
    status                  VARCHAR(16) NOT NULL DEFAULT 'PLANNING' CHECK (status IN ('PLANNING', 'IN_PROGRESS', 'CLOSED')),
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_review_kind_status ON review (kind_code, status);

ALTER TABLE activity ADD COLUMN IF NOT EXISTS review_id UUID REFERENCES review(id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_activity_review_project ON activity (review_id, project_id) WHERE review_id IS NOT NULL;
