-- 2026-12-31：专家组与评审关联专家组（规则见 DOC-02 §4.3、§8.3，结构见 DOC-06）。
-- 专家组由人员库中有专家角色的人员组成，用于专家组评审的专家分配；只停用不删除。
-- 评审增加 expert_group_id，专家组评审选用后，分派与更换专家限定在专家组成员中。

CREATE TABLE expert_group (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL UNIQUE,
  description           TEXT,
  is_active             INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE expert_group_member (
  group_id              TEXT NOT NULL REFERENCES expert_group(id) ON DELETE CASCADE,
  user_id               TEXT NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
  sort_order            INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX idx_expert_group_member_user ON expert_group_member (user_id);

ALTER TABLE review ADD COLUMN expert_group_id TEXT REFERENCES expert_group(id) ON DELETE SET NULL;
