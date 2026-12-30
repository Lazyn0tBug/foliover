-- 2026-12-31：专家组与评审关联专家组（规则见 DOC-02 §4.3、§8.3，结构见 DOC-06）。
-- 专家组由人员库中有专家角色的人员组成，用于专家组评审的专家分配；只停用不删除。
-- 评审增加 expert_group_id，专家组评审选用后，分派与更换专家限定在专家组成员中。

CREATE TABLE IF NOT EXISTS expert_group (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                    VARCHAR(120) NOT NULL UNIQUE,
    description             TEXT,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS expert_group_member (
    group_id                UUID NOT NULL REFERENCES expert_group(id) ON DELETE CASCADE,
    user_id                 UUID NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    sort_order              INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_expert_group_member_user ON expert_group_member (user_id);

ALTER TABLE review ADD COLUMN IF NOT EXISTS expert_group_id UUID REFERENCES expert_group(id) ON DELETE SET NULL;
