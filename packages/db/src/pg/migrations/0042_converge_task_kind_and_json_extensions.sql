-- 2026-12-31：收敛 TaskKind 为 5 类、解耦 capability_list 与任务树，并新增 5 个受控 JSON 扩展列（DOC-06 §3.29）。
-- 1. capability_list 去掉 task_id 外键列，唯一约束改为 UNIQUE(project_id)
-- 2. 清理交付环节 exit_task_ids_json / exit_codes_json 与 material_kind.suggested_task_kinds_json 后移除 CAPABILITY_INTAKE 模板与任务
-- 3. task_template.task_kind 与 task.task_kind 收敛为 MANAGEMENT | STAGE | REVIEW | CHECK | AFFAIR（GENERAL/CONFIRM -> AFFAIR）
-- 4. 新增 5 个默认 '{}' 的受控 JSON 扩展列：task_template.config_json, task.config_json, task_item_conclusion.detail_json,
--    capability.metadata_json, achievement.metadata_json

-- 1. 解耦 capability_list（合并同项目多份清单，去掉 task_id，改 UNIQUE(project_id)）
WITH keep AS (
  SELECT DISTINCT ON (project_id) id, project_id
  FROM capability_list
  ORDER BY project_id, updated_at DESC, id DESC
)
UPDATE capability_list_entry e
SET list_id = k.id
FROM capability_list cl
JOIN keep k ON k.project_id = cl.project_id
WHERE e.list_id = cl.id AND cl.id <> k.id;

WITH keep AS (
  SELECT DISTINCT ON (project_id) id
  FROM capability_list
  ORDER BY project_id, updated_at DESC, id DESC
)
DELETE FROM capability_list WHERE id NOT IN (SELECT id FROM keep);

ALTER TABLE capability_list DROP CONSTRAINT IF EXISTS capability_list_task_id_project_id_key;
ALTER TABLE capability_list DROP COLUMN IF EXISTS task_id;
ALTER TABLE capability_list ADD CONSTRAINT uq_capability_list_project UNIQUE (project_id);

-- 2. 清理交付环节结束点中对 CAPABILITY_INTAKE 任务的引用，随后删除 CAPABILITY_INTAKE 任务
UPDATE task t
SET exit_task_ids_json = COALESCE((
  SELECT jsonb_agg(elem)
  FROM jsonb_array_elements_text(t.exit_task_ids_json) AS elem
  WHERE elem NOT IN (SELECT id::text FROM task WHERE task_kind = 'CAPABILITY_INTAKE')
), '[]'::jsonb)
WHERE t.task_kind = 'STAGE'
  AND t.exit_task_ids_json <> '[]'::jsonb;

DELETE FROM task WHERE task_kind = 'CAPABILITY_INTAKE';

-- 3. 清理 task_template.exit_codes_json 与 material_kind.suggested_task_kinds_json
UPDATE task_template t
SET exit_codes_json = COALESCE((
  SELECT jsonb_agg(elem)
  FROM jsonb_array_elements_text(t.exit_codes_json) AS elem
  WHERE elem NOT IN (SELECT code FROM task_template WHERE task_kind = 'CAPABILITY_INTAKE')
), '[]'::jsonb)
WHERE t.task_kind = 'STAGE'
  AND t.exit_codes_json <> '[]'::jsonb;

UPDATE material_kind mk
SET suggested_task_kinds_json = COALESCE((
  SELECT jsonb_agg(DISTINCT mapped)
  FROM (
    SELECT CASE
      WHEN elem IN ('GENERAL', 'CONFIRM') THEN 'AFFAIR'
      ELSE elem
    END AS mapped
    FROM jsonb_array_elements_text(mk.suggested_task_kinds_json) AS elem
    WHERE elem <> 'CAPABILITY_INTAKE'
  ) sub
), '[]'::jsonb)
WHERE mk.suggested_task_kinds_json <> '[]'::jsonb;

-- 4. 更新 task_template 与 task 的 task_kind 及 CHECK 约束
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
    WHERE conrelid IN ('task_template'::regclass, 'task'::regclass) AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%task_kind%'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
END $$;

DELETE FROM task_template WHERE task_kind = 'CAPABILITY_INTAKE';
UPDATE task_template SET task_kind = 'AFFAIR' WHERE task_kind IN ('GENERAL', 'CONFIRM');
UPDATE task SET task_kind = 'AFFAIR' WHERE task_kind IN ('GENERAL', 'CONFIRM');

ALTER TABLE task_template
  DROP CONSTRAINT IF EXISTS ck_task_template_kind,
  DROP CONSTRAINT IF EXISTS ck_task_template_check_kind,
  DROP CONSTRAINT IF EXISTS ck_task_template_parent;

ALTER TABLE task_template
  ADD CONSTRAINT ck_task_template_kind CHECK (task_kind IN ('MANAGEMENT', 'STAGE', 'REVIEW', 'CHECK', 'AFFAIR')),
  ADD CONSTRAINT ck_task_template_check_kind CHECK ((task_kind = 'CHECK') = (check_kind IS NOT NULL)),
  ADD CONSTRAINT ck_task_template_parent CHECK (task_kind = 'MANAGEMENT' OR parent_code IS NOT NULL);

ALTER TABLE task
  DROP CONSTRAINT IF EXISTS ck_task_kind;

ALTER TABLE task
  ADD CONSTRAINT ck_task_kind CHECK (task_kind IN ('MANAGEMENT', 'STAGE', 'REVIEW', 'CHECK', 'AFFAIR'));

-- 5. 新增 5 个默认 '{}' 的受控 JSON 扩展列
ALTER TABLE task_template ADD COLUMN IF NOT EXISTS config_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE task ADD COLUMN IF NOT EXISTS config_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE task_item_conclusion ADD COLUMN IF NOT EXISTS detail_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE capability ADD COLUMN IF NOT EXISTS metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE achievement ADD COLUMN IF NOT EXISTS metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb;
