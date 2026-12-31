-- foliover:foreign-keys-off
-- 2026-12-31：收敛 TaskKind 为 5 类、解耦 capability_list 与任务树，并新增 5 个受控 JSON 扩展列（DOC-06 §3.29）。
-- 1. capability_list 去掉 task_id 外键列，唯一约束改为 UNIQUE(project_id)
-- 2. 清理交付环节 exit_task_ids_json / exit_codes_json 与 material_kind.suggested_task_kinds_json 后移除 CAPABILITY_INTAKE 模板与任务
-- 3. task_template.task_kind 与 task.task_kind 收敛为 MANAGEMENT | STAGE | REVIEW | CHECK | AFFAIR（GENERAL/CONFIRM -> AFFAIR）
-- 4. 新增 5 个默认 '{}' 的受控 JSON 扩展列：task_template.config_json, task.config_json, task_item_conclusion.detail_json,
--    capability.metadata_json, achievement.metadata_json

-- 1. 解耦 capability_list（去掉 task_id，按 project_id 唯一）
CREATE TABLE capability_list_new (
  id                    TEXT PRIMARY KEY,
  project_id            TEXT NOT NULL UNIQUE REFERENCES project(id) ON DELETE CASCADE,
  material_id           TEXT REFERENCES material(id) ON DELETE SET NULL,
  note                  TEXT,
  uploaded_by           TEXT REFERENCES sys_user(id),
  uploaded_at           TEXT,
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 若历史上同一项目存在多份清单，保留最新更新的一份，将其余条目并入保留清单
UPDATE capability_list_entry
SET list_id = (
  SELECT keep.id FROM capability_list keep
  WHERE keep.project_id = (SELECT cur.project_id FROM capability_list cur WHERE cur.id = capability_list_entry.list_id)
  ORDER BY keep.updated_at DESC, keep.id DESC LIMIT 1
)
WHERE list_id NOT IN (
  SELECT (
    SELECT keep.id FROM capability_list keep
    WHERE keep.project_id = cl.project_id
    ORDER BY keep.updated_at DESC, keep.id DESC LIMIT 1
  )
  FROM capability_list cl
);

INSERT OR IGNORE INTO capability_list_new
  (id, project_id, material_id, note, uploaded_by, uploaded_at, created_at, updated_at)
SELECT id, project_id, material_id, note, uploaded_by, uploaded_at, created_at, updated_at
FROM capability_list
ORDER BY updated_at DESC, id DESC;

DROP TABLE capability_list;
ALTER TABLE capability_list_new RENAME TO capability_list;
CREATE INDEX IF NOT EXISTS idx_capability_list_project ON capability_list (project_id);

-- 2. 清理交付环节结束点中对 CAPABILITY_INTAKE 任务的引用，随后删除 CAPABILITY_INTAKE 任务
UPDATE task
SET exit_task_ids_json = COALESCE((
  SELECT json_group_array(j.value)
  FROM json_each(task.exit_task_ids_json) AS j
  WHERE j.value NOT IN (SELECT id FROM task WHERE task_kind = 'CAPABILITY_INTAKE')
), '[]')
WHERE task_kind = 'STAGE'
  AND exit_task_ids_json <> '[]';

DELETE FROM meta_task_progress
WHERE meta_task_id IN (
  SELECT id FROM meta_task WHERE task_id IN (SELECT id FROM task WHERE task_kind = 'CAPABILITY_INTAKE')
);
DELETE FROM meta_task
WHERE task_id IN (SELECT id FROM task WHERE task_kind = 'CAPABILITY_INTAKE');
DELETE FROM material_list_entry
WHERE list_id IN (
  SELECT id FROM material_list WHERE task_id IN (SELECT id FROM task WHERE task_kind = 'CAPABILITY_INTAKE')
);
DELETE FROM material_list
WHERE task_id IN (SELECT id FROM task WHERE task_kind = 'CAPABILITY_INTAKE');
DELETE FROM task_item
WHERE task_id IN (SELECT id FROM task WHERE task_kind = 'CAPABILITY_INTAKE');
UPDATE task_item_conclusion
SET task_id = NULL
WHERE task_id IN (SELECT id FROM task WHERE task_kind = 'CAPABILITY_INTAKE');
DELETE FROM task WHERE task_kind = 'CAPABILITY_INTAKE';

-- 3. 清理 task_template.exit_codes_json 与 material_kind.suggested_task_kinds_json
UPDATE task_template
SET exit_codes_json = COALESCE((
  SELECT json_group_array(j.value)
  FROM json_each(task_template.exit_codes_json) AS j
  WHERE j.value NOT IN (SELECT code FROM task_template WHERE task_kind = 'CAPABILITY_INTAKE')
), '[]')
WHERE task_kind = 'STAGE'
  AND exit_codes_json <> '[]';

UPDATE material_kind
SET suggested_task_kinds_json = COALESCE((
  SELECT json_group_array(mapped)
  FROM (
    SELECT DISTINCT CASE
      WHEN j.value IN ('GENERAL', 'CONFIRM') THEN 'AFFAIR'
      ELSE j.value
    END AS mapped
    FROM json_each(material_kind.suggested_task_kinds_json) AS j
    WHERE j.value <> 'CAPABILITY_INTAKE'
  )
), '[]')
WHERE suggested_task_kinds_json <> '[]';

-- 4. 重建 task_template（收敛 task_kind 约束为 5 类，移除 CAPABILITY_INTAKE，新增 config_json）
CREATE TABLE task_template_new (
  code                      TEXT PRIMARY KEY,
  name                      TEXT NOT NULL,
  task_kind                 TEXT NOT NULL CHECK (task_kind IN ('MANAGEMENT', 'STAGE', 'REVIEW', 'CHECK', 'AFFAIR')),
  parent_code               TEXT REFERENCES task_template_new(code),
  sort_order                INTEGER NOT NULL DEFAULT 1,
  check_kind                TEXT CHECK (check_kind IS NULL OR check_kind IN ('MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME')),
  confirm_options_json      TEXT NOT NULL DEFAULT '[]',
  exit_codes_json           TEXT NOT NULL DEFAULT '[]',
  default_review_model_id   TEXT REFERENCES review_model(id),
  default_rubric_id         TEXT REFERENCES rubric(id),
  is_active                 INTEGER NOT NULL DEFAULT 1,
  updated_by                TEXT REFERENCES sys_user(id),
  created_at                TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at                TEXT NOT NULL DEFAULT (datetime('now')),
  preset_meta_tasks_json    TEXT NOT NULL DEFAULT '[]',
  uses_common_flow          INTEGER NOT NULL DEFAULT 0,
  default_material_set_code TEXT REFERENCES material_set(code),
  is_required               INTEGER NOT NULL DEFAULT 0,
  predecessor_codes_json    TEXT NOT NULL DEFAULT '[]',
  config_json               TEXT NOT NULL DEFAULT '{}',
  CHECK ((task_kind = 'CHECK') = (check_kind IS NOT NULL)),
  CHECK (task_kind = 'MANAGEMENT' OR parent_code IS NOT NULL)
);

INSERT INTO task_template_new (
  code, name, task_kind, parent_code, sort_order, check_kind, confirm_options_json,
  exit_codes_json, default_review_model_id, default_rubric_id, is_active, updated_by,
  created_at, updated_at, preset_meta_tasks_json, uses_common_flow, default_material_set_code,
  is_required, predecessor_codes_json, config_json
)
SELECT
  code,
  name,
  CASE WHEN task_kind IN ('GENERAL', 'CONFIRM') THEN 'AFFAIR' ELSE task_kind END,
  parent_code,
  sort_order,
  check_kind,
  confirm_options_json,
  exit_codes_json,
  default_review_model_id,
  default_rubric_id,
  is_active,
  updated_by,
  created_at,
  updated_at,
  preset_meta_tasks_json,
  uses_common_flow,
  default_material_set_code,
  is_required,
  predecessor_codes_json,
  '{}'
FROM task_template
WHERE task_kind <> 'CAPABILITY_INTAKE';

DROP TABLE task_template;
ALTER TABLE task_template_new RENAME TO task_template;
CREATE INDEX IF NOT EXISTS idx_task_template_parent ON task_template (parent_code);

-- 5. 重建 task 表（收敛 task_kind 约束为 5 类，新增 config_json）并为其余表新增受控 JSON 扩展列
CREATE TABLE task_new (
  id                    TEXT PRIMARY KEY,
  project_set_id        TEXT NOT NULL REFERENCES project_set(id) ON DELETE CASCADE,
  template_code         TEXT NOT NULL REFERENCES task_template(code),
  parent_id             TEXT REFERENCES task_new(id) ON DELETE CASCADE,
  name                  TEXT NOT NULL,
  task_kind             TEXT NOT NULL CHECK (task_kind IN ('MANAGEMENT', 'STAGE', 'REVIEW', 'CHECK', 'AFFAIR')),
  check_kind            TEXT CHECK (check_kind IS NULL OR check_kind IN ('MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME')),
  sort_order            INTEGER NOT NULL DEFAULT 1,
  is_required           INTEGER NOT NULL DEFAULT 0,
  confirm_options_json  TEXT NOT NULL DEFAULT '[]',
  exit_task_ids_json    TEXT NOT NULL DEFAULT '[]',
  predecessor_ids_json  TEXT NOT NULL DEFAULT '[]',
  review_model_id       TEXT REFERENCES review_model(id),
  rubric_id             TEXT REFERENCES rubric(id),
  started_at            TEXT,
  created_by            TEXT REFERENCES sys_user(id),
  updated_by            TEXT REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
  config_json           TEXT NOT NULL DEFAULT '{}'
);

INSERT INTO task_new (
  id, project_set_id, template_code, parent_id, name, task_kind, check_kind, sort_order,
  is_required, confirm_options_json, exit_task_ids_json, predecessor_ids_json,
  review_model_id, rubric_id, started_at, created_by, updated_by, created_at, updated_at, config_json
)
SELECT
  id, project_set_id, template_code, parent_id, name,
  CASE WHEN task_kind IN ('GENERAL', 'CONFIRM') THEN 'AFFAIR' ELSE task_kind END,
  check_kind, sort_order, is_required, confirm_options_json, exit_task_ids_json,
  predecessor_ids_json, review_model_id, rubric_id, started_at, created_by, updated_by,
  created_at, updated_at, '{}'
FROM task;

DROP TABLE task;
ALTER TABLE task_new RENAME TO task;
CREATE INDEX IF NOT EXISTS idx_task_project_set ON task (project_set_id);
CREATE INDEX IF NOT EXISTS idx_task_parent ON task (parent_id);

ALTER TABLE task_item_conclusion ADD COLUMN detail_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE capability ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE achievement ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';
