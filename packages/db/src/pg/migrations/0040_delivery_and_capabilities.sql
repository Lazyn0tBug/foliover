-- 2026-12-31：交付、能力与成果（规则见 DOC-02 §4.8、§8.5，结构见 DOC-06）。
-- 1. 扩展 confirmation 约束，支持 OUTCOME_COLLECTION_CONFIRMATION 与 CAPABILITY_INTAKE_CONFIRMATION。
-- 2. 新增独立的能力与成果域 5 张表：capability_list、capability_list_entry、capability、
--    capability_relation、achievement。

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'confirmation'::regclass AND contype = 'c'
  LOOP
    EXECUTE format('ALTER TABLE confirmation DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE confirmation
  ADD CONSTRAINT ck_confirmation_kind CHECK (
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
  ADD CONSTRAINT ck_confirmation_target_type CHECK (
    target_type IN ('REVIEW_ROUND', 'PROJECT', 'CHECK_ROUND', 'TASK_ITEM')
  ),
  ADD CONSTRAINT ck_confirmation_basis CHECK (
    basis IS NULL OR basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED')
  ),
  ADD CONSTRAINT ck_confirmation_project_required CHECK (
    target_type = 'CHECK_ROUND' OR project_id IS NOT NULL
  ),
  ADD CONSTRAINT ck_confirmation_combo CHECK (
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
  );

CREATE TABLE IF NOT EXISTS capability_list (
  id                    UUID PRIMARY KEY,
  task_id               UUID NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  project_id            UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  material_id           UUID REFERENCES material(id) ON DELETE SET NULL,
  note                  TEXT,
  uploaded_by           UUID REFERENCES sys_user(id),
  uploaded_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_capability_list_project ON capability_list (project_id);

CREATE TABLE IF NOT EXISTS capability (
  id                    UUID PRIMARY KEY,
  capability_type       VARCHAR(32) NOT NULL CHECK (capability_type IN ('MODULE', 'AGENT', 'BUSINESS_MODEL', 'OTHER')),
  name                  VARCHAR(200) NOT NULL,
  description           TEXT NOT NULL DEFAULT '',
  version               VARCHAR(64),
  previous_version_id   UUID REFERENCES capability(id) ON DELETE SET NULL,
  source_project_id     UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  source_entry_id       UUID,
  availability_override VARCHAR(24) CHECK (availability_override IS NULL OR availability_override IN ('AVAILABLE', 'DEPRECATED', 'UNAVAILABLE')),
  created_by            UUID NOT NULL REFERENCES sys_user(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_capability_source_project ON capability (source_project_id);
CREATE INDEX IF NOT EXISTS idx_capability_prev_version ON capability (previous_version_id);

CREATE TABLE IF NOT EXISTS capability_list_entry (
  id                    UUID PRIMARY KEY,
  list_id               UUID NOT NULL REFERENCES capability_list(id) ON DELETE CASCADE,
  name                  VARCHAR(200) NOT NULL,
  entry_kind            VARCHAR(24) NOT NULL CHECK (entry_kind IN ('CAPABILITY', 'ACHIEVEMENT')),
  type_code             VARCHAR(32) NOT NULL,
  description           TEXT,
  version               VARCHAR(64),
  registration_no       VARCHAR(128),
  registered_at         VARCHAR(32),
  resolution            VARCHAR(24) CHECK (resolution IS NULL OR resolution IN ('NEW', 'NEW_VERSION', 'LINK')),
  target_capability_id  UUID REFERENCES capability(id) ON DELETE SET NULL,
  status                VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'REGISTERED')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cap_entry_list ON capability_list_entry (list_id);
CREATE INDEX IF NOT EXISTS idx_cap_entry_target ON capability_list_entry (target_capability_id);

CREATE TABLE IF NOT EXISTS capability_relation (
  id                    UUID PRIMARY KEY,
  from_capability_id    UUID NOT NULL REFERENCES capability(id) ON DELETE CASCADE,
  to_capability_id      UUID NOT NULL REFERENCES capability(id) ON DELETE CASCADE,
  relation_type         VARCHAR(24) NOT NULL CHECK (relation_type IN ('DEPENDS_ON', 'DERIVED_FROM', 'REUSES')),
  created_by            UUID NOT NULL REFERENCES sys_user(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (from_capability_id <> to_capability_id),
  UNIQUE (from_capability_id, to_capability_id, relation_type)
);

CREATE INDEX IF NOT EXISTS idx_cap_rel_from ON capability_relation (from_capability_id);
CREATE INDEX IF NOT EXISTS idx_cap_rel_to ON capability_relation (to_capability_id);

CREATE TABLE IF NOT EXISTS achievement (
  id                    UUID PRIMARY KEY,
  achievement_type      VARCHAR(32) NOT NULL CHECK (achievement_type IN ('PATENT', 'SOFTWARE_COPYRIGHT', 'OTHER')),
  title                 VARCHAR(200) NOT NULL,
  status                VARCHAR(24) NOT NULL DEFAULT 'APPLYING' CHECK (status IN ('APPLYING', 'GRANTED', 'INVALID')),
  registration_no       VARCHAR(128),
  registered_at         VARCHAR(32),
  source_project_id     UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  source_entry_id       UUID REFERENCES capability_list_entry(id) ON DELETE SET NULL,
  created_by            UUID NOT NULL REFERENCES sys_user(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_achievement_source_project ON achievement (source_project_id);
