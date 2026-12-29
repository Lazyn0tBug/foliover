-- 2026-12-29：项目集的任务树（规则见 DOC-02 §4.2、§8.2，结构见 DOC-06 §3.17）。
-- 原 task 与 task_project 记的是评审分派，改名为 review_assignment 与 review_assignment_project，
-- 「任务」一词让给项目集里的任务。任务模板加必要性与前置任务：研发管理与五个环节默认必要，
-- 必要的任务要先改为不必要才能废弃；前置任务没有完成的，任务不能开始。
-- 任务树在创建项目集时按当时的模板复制，复制后与模板无关；已有的项目集在这里按当前模板建一次：
-- 启用的模板（上级也都启用）各复制一个任务，连同启用的预设元任务（沿用通用流程的取通用流程），
-- 以及按启用的默认材料集复制出的材料清单（编辑中）。

ALTER TABLE task RENAME TO review_assignment;
ALTER TABLE task_project RENAME TO review_assignment_project;
DROP INDEX IF EXISTS idx_task_source;
DROP INDEX IF EXISTS idx_task_owner;
DROP INDEX IF EXISTS idx_task_project_project;
CREATE INDEX IF NOT EXISTS idx_review_assignment_source ON review_assignment (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_review_assignment_owner ON review_assignment (assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_review_assignment_project ON review_assignment_project (project_id);

ALTER TABLE task_template ADD COLUMN is_required INTEGER NOT NULL DEFAULT 0;
ALTER TABLE task_template ADD COLUMN predecessor_codes_json TEXT NOT NULL DEFAULT '[]';
UPDATE task_template SET is_required = 1 WHERE task_kind IN ('MANAGEMENT', 'STAGE');

-- 预设的前置任务：只写给仍然存在的模板，前置也须存在
UPDATE task_template SET predecessor_codes_json = '["INIT_PREP"]'
WHERE code = 'INIT_TECH_REVIEW' AND predecessor_codes_json = '[]'
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('INIT_PREP')) = 1;
UPDATE task_template SET predecessor_codes_json = '["INIT_PREP"]'
WHERE code = 'INIT_BIZ_REVIEW' AND predecessor_codes_json = '[]'
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('INIT_PREP')) = 1;
UPDATE task_template SET predecessor_codes_json = '["INIT_PREP"]'
WHERE code = 'INIT_REVIEW' AND predecessor_codes_json = '[]'
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('INIT_PREP')) = 1;
UPDATE task_template SET predecessor_codes_json = '["INIT_REVIEW"]'
WHERE code = 'INIT_CONFIRM' AND predecessor_codes_json = '[]'
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('INIT_REVIEW')) = 1;
UPDATE task_template SET predecessor_codes_json = '["OUTCOME_CHECK", "INCOME_AUDIT"]'
WHERE code = 'FINAL_ACCEPT_REVIEW' AND predecessor_codes_json = '[]'
  AND (SELECT COUNT(*) FROM task_template p WHERE p.code IN ('OUTCOME_CHECK', 'INCOME_AUDIT')) = 2;

CREATE TABLE IF NOT EXISTS task (
  id                    TEXT PRIMARY KEY,
  project_set_id        TEXT NOT NULL REFERENCES project_set(id) ON DELETE CASCADE,
  template_code         TEXT NOT NULL REFERENCES task_template(code),
  parent_id             TEXT REFERENCES task(id) ON DELETE CASCADE,
  name                  TEXT NOT NULL,
  task_kind             TEXT NOT NULL CHECK (task_kind IN ('MANAGEMENT', 'STAGE', 'GENERAL', 'REVIEW', 'CHECK', 'CONFIRM', 'CAPABILITY_INTAKE')),
  check_kind            TEXT CHECK (check_kind IS NULL OR check_kind IN ('MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME')),
  sort_order            INTEGER NOT NULL DEFAULT 1,
  is_required           INTEGER NOT NULL DEFAULT 0,
  confirm_options_json  TEXT NOT NULL DEFAULT '[]',
  exit_task_ids_json    TEXT NOT NULL DEFAULT '[]',
  predecessor_ids_json  TEXT NOT NULL DEFAULT '[]',
  review_model_id       TEXT REFERENCES review_model(id),
  rubric_id             TEXT REFERENCES rubric(id),
  allow_late_join       INTEGER NOT NULL DEFAULT 0,
  started_at            TEXT,
  created_by            TEXT REFERENCES sys_user(id),
  updated_by            TEXT REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_task_project_set ON task (project_set_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_task_parent ON task (parent_id);

CREATE TABLE IF NOT EXISTS meta_task (
  id                    TEXT PRIMARY KEY,
  task_id               TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  template_code         TEXT REFERENCES meta_task_template(code),
  phase                 TEXT CHECK (phase IS NULL OR phase IN ('PREPARE', 'EXECUTE', 'CONFIRM')),
  sort_order            INTEGER NOT NULL DEFAULT 1,
  name                  TEXT NOT NULL,
  actor                 TEXT NOT NULL CHECK (actor IN ('BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT', 'SYSTEM')),
  provides_json         TEXT NOT NULL DEFAULT '[]',
  cites_json            TEXT NOT NULL DEFAULT '[]',
  condition             TEXT CHECK (condition IS NULL OR condition IN ('FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE')),
  completion_mode       TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK (completion_mode IN ('PROVIDED', 'CONFIRMED', 'SYSTEM')),
  notify_roles_json     TEXT NOT NULL DEFAULT '[]',
  notify_at             TEXT CHECK (notify_at IS NULL OR notify_at IN ('START', 'DONE')),
  note                  TEXT,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_meta_task_task ON meta_task (task_id, phase, sort_order);

CREATE TABLE IF NOT EXISTS material_list (
  id                    TEXT PRIMARY KEY,
  task_id               TEXT NOT NULL UNIQUE REFERENCES task(id) ON DELETE CASCADE,
  source_set_code       TEXT REFERENCES material_set(code),
  status                TEXT NOT NULL DEFAULT 'EDITING' CHECK (status IN ('EDITING', 'PUBLISHED')),
  published_at          TEXT,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS material_list_entry (
  list_id               TEXT NOT NULL REFERENCES material_list(id) ON DELETE CASCADE,
  seq                   INTEGER NOT NULL,
  material_kind_code    TEXT NOT NULL REFERENCES material_kind(code),
  submitter             TEXT NOT NULL CHECK (submitter IN ('PROJECT_MEMBER', 'BIZ_ADMIN')),
  required              INTEGER NOT NULL DEFAULT 1,
  note                  TEXT,
  PRIMARY KEY (list_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_material_list_entry_kind ON material_list_entry (material_kind_code);

-- 已有项目集按当前模板建一次任务树
CREATE TEMP TABLE active_template AS
WITH RECURSIVE a(code) AS (
  SELECT code FROM task_template WHERE parent_code IS NULL AND is_active = 1
  UNION ALL
  SELECT t.code FROM task_template t JOIN a ON t.parent_code = a.code WHERE t.is_active = 1
)
SELECT code FROM a;

INSERT INTO task (id, project_set_id, template_code, name, task_kind, check_kind, sort_order,
  is_required, confirm_options_json, review_model_id, rubric_id, allow_late_join)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
  ps.id, t.code, t.name, t.task_kind, t.check_kind, t.sort_order, t.is_required,
  CASE WHEN t.task_kind = 'CONFIRM' THEN t.confirm_options_json ELSE '[]' END,
  CASE WHEN t.task_kind = 'REVIEW' THEN t.default_review_model_id END,
  CASE WHEN t.task_kind = 'REVIEW' THEN t.default_rubric_id END,
  CASE WHEN t.task_kind = 'REVIEW' THEN t.allow_late_join ELSE 0 END
FROM project_set ps
JOIN task_template t ON t.code IN (SELECT code FROM active_template);
UPDATE task SET parent_id = (
  SELECT p.id FROM task p JOIN task_template t ON t.code = task.template_code
  WHERE p.project_set_id = task.project_set_id AND p.template_code = t.parent_code
);
UPDATE task SET exit_task_ids_json = COALESCE((
  SELECT json_group_array(p.id)
  FROM task_template t, json_each(t.exit_codes_json) j
  JOIN task p ON p.template_code = j.value AND p.project_set_id = task.project_set_id
  WHERE t.code = task.template_code
), '[]')
WHERE task_kind = 'STAGE';
UPDATE task SET predecessor_ids_json = COALESCE((
  SELECT json_group_array(p.id)
  FROM task_template t, json_each(t.predecessor_codes_json) j
  JOIN task p ON p.template_code = j.value AND p.project_set_id = task.project_set_id
  WHERE t.code = task.template_code
), '[]');

INSERT INTO meta_task (id, task_id, template_code, phase, sort_order, name, actor, provides_json,
  cites_json, condition, completion_mode, notify_roles_json, notify_at, note)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
  k.id, m.code, json_extract(j.value, '$.phase'), json_extract(j.value, '$.sortOrder'), m.name,
  m.actor, m.provides_json, m.cites_json, m.condition, m.completion_mode, m.notify_roles_json,
  m.notify_at, m.note
FROM task k
JOIN task_template t ON t.code = k.template_code
JOIN json_each(CASE WHEN t.uses_common_flow = 1
  THEN COALESCE((SELECT f.preset_meta_tasks_json FROM common_flow f WHERE f.task_kind = t.task_kind), '[]')
  ELSE t.preset_meta_tasks_json END) j
JOIN meta_task_template m ON m.code = json_extract(j.value, '$.metaTaskCode') AND m.is_active = 1;

INSERT INTO material_list (id, task_id, source_set_code)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))), k.id, s.code
FROM task k
JOIN task_template t ON t.code = k.template_code
JOIN material_set s ON s.code = t.default_material_set_code AND s.is_active = 1;
INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
SELECT l.id, e.seq, e.material_kind_code, mk.default_submitter, e.required, e.note
FROM material_list l
JOIN material_set_entry e ON e.set_code = l.source_set_code
JOIN material_kind mk ON mk.code = e.material_kind_code;
DROP TABLE active_template;
