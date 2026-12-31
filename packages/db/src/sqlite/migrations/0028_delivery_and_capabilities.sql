-- foliover:foreign-keys-off
-- 2026-12-31：交付、能力与成果（规则见 DOC-02 §4.8、§8.5，结构见 DOC-06）。
-- 1. 扩展 confirmation 约束，支持 OUTCOME_COLLECTION_CONFIRMATION（成果归集确认）与
--    CAPABILITY_INTAKE_CONFIRMATION（能力入库确认：REGISTERED 已入库 / NONE 无须入库）。
-- 2. 新增独立的能力与成果域 5 张表：capability_list、capability_list_entry、capability、
--    capability_relation、achievement，仅通过 source_project_id 轻引用项目，与研发主线解耦。

CREATE TABLE confirmation_new (
  id                    TEXT PRIMARY KEY,
  kind                  TEXT NOT NULL CHECK (
    kind IN (
      'REVIEW_RESULT',
      'RESEARCH_TERMINATION',
      'INITIATION_CONFIRMATION',
      'INITIATION_TERMINATION',
      'MONTHLY_CHECK_CONFIRMATION',
      'INITIAL_TEST_CONFIRMATION',
      'OUTCOME_CHECK_CONFIRMATION',
      'INCOME_AUDIT_CONFIRMATION',
      'OUTCOME_COLLECTION_CONFIRMATION',
      'CAPABILITY_INTAKE_CONFIRMATION'
    )
  ),
  target_type           TEXT NOT NULL CHECK (
    target_type IN ('REVIEW_ROUND', 'PROJECT', 'CHECK_ROUND', 'TASK_ITEM')
  ),
  target_id             TEXT NOT NULL,
  project_id            TEXT REFERENCES project(id) ON DELETE CASCADE,
  result                TEXT NOT NULL,
  basis                 TEXT CHECK (basis IS NULL OR basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED')),
  material_refs_json    TEXT NOT NULL DEFAULT '[]',
  note                  TEXT,
  supersedes_id         TEXT UNIQUE REFERENCES confirmation_new(id),
  registered_by         TEXT NOT NULL REFERENCES sys_user(id),
  registered_at         TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (target_type = 'CHECK_ROUND' OR project_id IS NOT NULL),
  CHECK (
    (kind = 'REVIEW_RESULT' AND target_type = 'REVIEW_ROUND' AND result IN ('PASSED', 'FAILED'))
    OR (kind = 'RESEARCH_TERMINATION' AND target_type = 'PROJECT' AND result IN ('TERMINATED', 'REVOKED'))
    OR (kind = 'INITIATION_CONFIRMATION' AND target_type = 'PROJECT' AND result IN ('INITIATED', 'NOT_INITIATED'))
    OR (kind = 'INITIATION_TERMINATION' AND target_type = 'PROJECT' AND result IN ('RETURNED', 'WITHDRAWN'))
    OR (kind = 'MONTHLY_CHECK_CONFIRMATION' AND target_type = 'CHECK_ROUND' AND result IN ('CONFIRMED'))
    OR (kind = 'INITIAL_TEST_CONFIRMATION' AND target_type IN ('TASK_ITEM', 'PROJECT') AND result IN ('PASSED'))
    OR (kind = 'OUTCOME_CHECK_CONFIRMATION' AND target_type IN ('TASK_ITEM', 'PROJECT') AND result IN ('CONFIRMED'))
    OR (kind = 'INCOME_AUDIT_CONFIRMATION' AND target_type IN ('TASK_ITEM', 'PROJECT') AND result IN ('MET', 'NOT_MET'))
    OR (kind = 'OUTCOME_COLLECTION_CONFIRMATION' AND target_type = 'PROJECT' AND result IN ('CONFIRMED'))
    OR (kind = 'CAPABILITY_INTAKE_CONFIRMATION' AND target_type = 'PROJECT' AND result IN ('REGISTERED', 'NONE'))
  )
);

INSERT INTO confirmation_new
  (id, kind, target_type, target_id, project_id, result, basis, material_refs_json, note,
   supersedes_id, registered_by, registered_at)
SELECT id, kind, target_type, target_id, project_id, result, basis, material_refs_json, note,
       supersedes_id, registered_by, registered_at
FROM confirmation;

DROP TABLE confirmation;
ALTER TABLE confirmation_new RENAME TO confirmation;
CREATE INDEX idx_confirmation_target ON confirmation (target_type, target_id);
CREATE INDEX idx_confirmation_project ON confirmation (project_id, kind);

-- 能力入库清单（每项目一份，与能力入库任务关联）
CREATE TABLE IF NOT EXISTS capability_list (
  id                    TEXT PRIMARY KEY,
  task_id               TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  material_id           TEXT REFERENCES material(id) ON DELETE SET NULL,
  note                  TEXT,
  uploaded_by           TEXT REFERENCES sys_user(id),
  uploaded_at           TEXT,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (task_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_capability_list_project ON capability_list (project_id);

-- 能力目录（不预置数据，来源于能力入库）
CREATE TABLE IF NOT EXISTS capability (
  id                    TEXT PRIMARY KEY,
  capability_type       TEXT NOT NULL CHECK (capability_type IN ('MODULE', 'AGENT', 'BUSINESS_MODEL', 'OTHER')),
  name                  TEXT NOT NULL,
  description           TEXT NOT NULL DEFAULT '',
  version               TEXT,
  previous_version_id   TEXT REFERENCES capability(id) ON DELETE SET NULL,
  source_project_id     TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  source_entry_id       TEXT,
  availability_override TEXT CHECK (availability_override IS NULL OR availability_override IN ('AVAILABLE', 'DEPRECATED', 'UNAVAILABLE')),
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_capability_source_project ON capability (source_project_id);
CREATE INDEX IF NOT EXISTS idx_capability_prev_version ON capability (previous_version_id);

-- 拟入库条目（能力清单中的一项能力或成果）
CREATE TABLE IF NOT EXISTS capability_list_entry (
  id                    TEXT PRIMARY KEY,
  list_id               TEXT NOT NULL REFERENCES capability_list(id) ON DELETE CASCADE,
  name                  TEXT NOT NULL,
  entry_kind            TEXT NOT NULL CHECK (entry_kind IN ('CAPABILITY', 'ACHIEVEMENT')),
  type_code             TEXT NOT NULL,
  description           TEXT,
  version               TEXT,
  registration_no       TEXT,
  registered_at         TEXT,
  resolution            TEXT CHECK (resolution IS NULL OR resolution IN ('NEW', 'NEW_VERSION', 'LINK')),
  target_capability_id  TEXT REFERENCES capability(id) ON DELETE SET NULL,
  status                TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'REGISTERED')),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_cap_entry_list ON capability_list_entry (list_id);
CREATE INDEX IF NOT EXISTS idx_cap_entry_target ON capability_list_entry (target_capability_id);

-- 能力血缘关系（依赖、派生、复用）
CREATE TABLE IF NOT EXISTS capability_relation (
  id                    TEXT PRIMARY KEY,
  from_capability_id    TEXT NOT NULL REFERENCES capability(id) ON DELETE CASCADE,
  to_capability_id      TEXT NOT NULL REFERENCES capability(id) ON DELETE CASCADE,
  relation_type         TEXT NOT NULL CHECK (relation_type IN ('DEPENDS_ON', 'DERIVED_FROM', 'REUSES')),
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (from_capability_id <> to_capability_id),
  UNIQUE (from_capability_id, to_capability_id, relation_type)
);

CREATE INDEX IF NOT EXISTS idx_cap_rel_from ON capability_relation (from_capability_id);
CREATE INDEX IF NOT EXISTS idx_cap_rel_to ON capability_relation (to_capability_id);

-- 成果目录（专利、软著等可登记成果）
CREATE TABLE IF NOT EXISTS achievement (
  id                    TEXT PRIMARY KEY,
  achievement_type      TEXT NOT NULL CHECK (achievement_type IN ('PATENT', 'SOFTWARE_COPYRIGHT', 'OTHER')),
  title                 TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'APPLYING' CHECK (status IN ('APPLYING', 'GRANTED', 'INVALID')),
  registration_no       TEXT,
  registered_at         TEXT,
  source_project_id     TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  source_entry_id       TEXT REFERENCES capability_list_entry(id) ON DELETE SET NULL,
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_achievement_source_project ON achievement (source_project_id);
