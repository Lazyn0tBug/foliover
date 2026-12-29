-- 2026-12-29：项目集的任务树（规则见 DOC-02 §4.2、§8.2，结构见 DOC-06 §3.17）。
-- 原 task 与 task_project 记的是评审分派，改名为 review_assignment 与 review_assignment_project，
-- 「任务」一词让给项目集里的任务。任务模板加必要性与前置任务：研发管理与五个环节默认必要，
-- 必要的任务要先改为不必要才能废弃；前置任务没有完成的，任务不能开始。
-- 任务树在创建项目集时按当时的模板复制，复制后与模板无关；已有的项目集在这里按当前模板建一次：
-- 启用的模板（上级也都启用）各复制一个任务，连同启用的预设元任务（沿用通用流程的取通用流程），
-- 以及按启用的默认材料集复制出的材料清单（编辑中）。

ALTER TABLE task RENAME TO review_assignment;
ALTER TABLE task_project RENAME TO review_assignment_project;
ALTER INDEX IF EXISTS idx_task_source RENAME TO idx_review_assignment_source;
ALTER INDEX IF EXISTS idx_task_owner RENAME TO idx_review_assignment_owner;
ALTER INDEX IF EXISTS idx_task_project_project RENAME TO idx_review_assignment_project;

ALTER TABLE task_template ADD COLUMN is_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE task_template ADD COLUMN predecessor_codes_json JSONB NOT NULL DEFAULT '[]'::jsonb;
UPDATE task_template SET is_required = TRUE WHERE task_kind IN ('MANAGEMENT', 'STAGE');

-- 预设的前置任务：只写给仍然存在的模板，前置也须存在
UPDATE task_template SET predecessor_codes_json = '["INIT_PREP"]'::jsonb
WHERE code = 'INIT_TECH_REVIEW' AND predecessor_codes_json = '[]'::jsonb
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('INIT_PREP')) = 1;
UPDATE task_template SET predecessor_codes_json = '["INIT_PREP"]'::jsonb
WHERE code = 'INIT_BIZ_REVIEW' AND predecessor_codes_json = '[]'::jsonb
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('INIT_PREP')) = 1;
UPDATE task_template SET predecessor_codes_json = '["INIT_PREP"]'::jsonb
WHERE code = 'INIT_REVIEW' AND predecessor_codes_json = '[]'::jsonb
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('INIT_PREP')) = 1;
UPDATE task_template SET predecessor_codes_json = '["INIT_REVIEW"]'::jsonb
WHERE code = 'INIT_CONFIRM' AND predecessor_codes_json = '[]'::jsonb
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('INIT_REVIEW')) = 1;
UPDATE task_template SET predecessor_codes_json = '["OUTCOME_CHECK", "INCOME_AUDIT"]'::jsonb
WHERE code = 'FINAL_ACCEPT_REVIEW' AND predecessor_codes_json = '[]'::jsonb
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('OUTCOME_CHECK', 'INCOME_AUDIT')) = 2;

CREATE TABLE IF NOT EXISTS task (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_set_id        UUID NOT NULL REFERENCES project_set(id) ON DELETE CASCADE,
  template_code         VARCHAR(32) NOT NULL REFERENCES task_template(code),
  parent_id             UUID REFERENCES task(id) ON DELETE CASCADE,
  name                  VARCHAR(60) NOT NULL,
  task_kind             VARCHAR(24) NOT NULL CHECK (task_kind IN ('MANAGEMENT', 'STAGE', 'GENERAL', 'REVIEW', 'CHECK', 'CONFIRM', 'CAPABILITY_INTAKE')),
  check_kind            VARCHAR(24) CHECK (check_kind IS NULL OR check_kind IN ('MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME')),
  sort_order            INTEGER NOT NULL DEFAULT 1,
  is_required           BOOLEAN NOT NULL DEFAULT FALSE,
  confirm_options_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  exit_task_ids_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
  predecessor_ids_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  review_model_id       UUID REFERENCES review_model(id),
  rubric_id             UUID REFERENCES rubric(id),
  allow_late_join       BOOLEAN NOT NULL DEFAULT FALSE,
  started_at            TIMESTAMPTZ,
  created_by            UUID REFERENCES sys_user(id),
  updated_by            UUID REFERENCES sys_user(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_task_project_set ON task (project_set_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_task_parent ON task (parent_id);

CREATE TABLE IF NOT EXISTS meta_task (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id               UUID NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  template_code         VARCHAR(40) REFERENCES meta_task_template(code),
  phase                 VARCHAR(12) CHECK (phase IS NULL OR phase IN ('PREPARE', 'EXECUTE', 'CONFIRM')),
  sort_order            INTEGER NOT NULL DEFAULT 1,
  name                  VARCHAR(60) NOT NULL,
  actor                 VARCHAR(20) NOT NULL CHECK (actor IN ('BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT', 'SYSTEM')),
  provides_json         JSONB NOT NULL DEFAULT '[]'::jsonb,
  cites_json            JSONB NOT NULL DEFAULT '[]'::jsonb,
  condition             VARCHAR(24) CHECK (condition IS NULL OR condition IN ('FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE')),
  completion_mode       VARCHAR(12) NOT NULL DEFAULT 'CONFIRMED' CHECK (completion_mode IN ('PROVIDED', 'CONFIRMED', 'SYSTEM')),
  notify_roles_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  notify_at             VARCHAR(8) CHECK (notify_at IS NULL OR notify_at IN ('START', 'DONE')),
  note                  TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_meta_task_task ON meta_task (task_id, phase, sort_order);

CREATE TABLE IF NOT EXISTS material_list (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id               UUID NOT NULL UNIQUE REFERENCES task(id) ON DELETE CASCADE,
  source_set_code       VARCHAR(40) REFERENCES material_set(code),
  status                VARCHAR(12) NOT NULL DEFAULT 'EDITING' CHECK (status IN ('EDITING', 'PUBLISHED')),
  published_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS material_list_entry (
  list_id               UUID NOT NULL REFERENCES material_list(id) ON DELETE CASCADE,
  seq                   INTEGER NOT NULL,
  material_kind_code    VARCHAR(40) NOT NULL REFERENCES material_kind(code),
  submitter             VARCHAR(20) NOT NULL CHECK (submitter IN ('PROJECT_MEMBER', 'BIZ_ADMIN')),
  required              BOOLEAN NOT NULL DEFAULT TRUE,
  note                  TEXT,
  PRIMARY KEY (list_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_material_list_entry_kind ON material_list_entry (material_kind_code);

-- 已有项目集按当前模板建一次任务树
CREATE TEMP TABLE active_template ON COMMIT DROP AS
WITH RECURSIVE a(code) AS (
  SELECT code FROM task_template WHERE parent_code IS NULL AND is_active
  UNION ALL
  SELECT t.code FROM task_template t JOIN a ON t.parent_code = a.code WHERE t.is_active
)
SELECT code FROM a;

INSERT INTO task (project_set_id, template_code, name, task_kind, check_kind, sort_order,
  is_required, confirm_options_json, review_model_id, rubric_id, allow_late_join)
SELECT ps.id, t.code, t.name, t.task_kind, t.check_kind, t.sort_order, t.is_required,
  CASE WHEN t.task_kind = 'CONFIRM' THEN t.confirm_options_json ELSE '[]'::jsonb END,
  CASE WHEN t.task_kind = 'REVIEW' THEN t.default_review_model_id END,
  CASE WHEN t.task_kind = 'REVIEW' THEN t.default_rubric_id END,
  t.task_kind = 'REVIEW' AND t.allow_late_join
FROM project_set ps
JOIN task_template t ON t.code IN (SELECT code FROM active_template);
UPDATE task SET parent_id = p.id
FROM task_template t, task p
WHERE t.code = task.template_code AND p.project_set_id = task.project_set_id AND p.template_code = t.parent_code;
UPDATE task SET exit_task_ids_json = COALESCE((
  SELECT jsonb_agg(p.id::text ORDER BY j.ord)
  FROM task_template t
  CROSS JOIN LATERAL jsonb_array_elements_text(t.exit_codes_json) WITH ORDINALITY AS j(code, ord)
  JOIN task p ON p.template_code = j.code AND p.project_set_id = task.project_set_id
  WHERE t.code = task.template_code
), '[]'::jsonb)
WHERE task_kind = 'STAGE';
UPDATE task SET predecessor_ids_json = COALESCE((
  SELECT jsonb_agg(p.id::text ORDER BY j.ord)
  FROM task_template t
  CROSS JOIN LATERAL jsonb_array_elements_text(t.predecessor_codes_json) WITH ORDINALITY AS j(code, ord)
  JOIN task p ON p.template_code = j.code AND p.project_set_id = task.project_set_id
  WHERE t.code = task.template_code
), '[]'::jsonb);

INSERT INTO meta_task (task_id, template_code, phase, sort_order, name, actor, provides_json,
  cites_json, condition, completion_mode, notify_roles_json, notify_at, note)
SELECT k.id, m.code, j.value->>'phase', (j.value->>'sortOrder')::int, m.name,
  m.actor, m.provides_json, m.cites_json, m.condition, m.completion_mode, m.notify_roles_json,
  m.notify_at, m.note
FROM task k
JOIN task_template t ON t.code = k.template_code
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN t.uses_common_flow
  THEN COALESCE((SELECT f.preset_meta_tasks_json FROM common_flow f WHERE f.task_kind = t.task_kind), '[]'::jsonb)
  ELSE t.preset_meta_tasks_json END) AS j(value)
JOIN meta_task_template m ON m.code = j.value->>'metaTaskCode' AND m.is_active;

INSERT INTO material_list (task_id, source_set_code)
SELECT k.id, s.code
FROM task k
JOIN task_template t ON t.code = k.template_code
JOIN material_set s ON s.code = t.default_material_set_code AND s.is_active;
INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
SELECT l.id, e.seq, e.material_kind_code, mk.default_submitter, e.required, e.note
FROM material_list l
JOIN material_set_entry e ON e.set_code = l.source_set_code
JOIN material_kind mk ON mk.code = e.material_kind_code;
