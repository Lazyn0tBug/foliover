-- foliover:foreign-keys-off
-- 2026-12-29：项目批次升格为项目集，每个项目必属一个项目集（规则见 DOC-02 §4.1、§7.2，结构见 DOC-06 §3.11）。
-- 没有批次的项目迁入新建的「默认项目集」（编码 DEFAULT）；project 表重建，把 project_set_id 改为必填。
ALTER TABLE project_batch RENAME TO project_set;
ALTER TABLE project_set RENAME COLUMN batch_code TO code;
INSERT INTO project_set (id, code, name, description, sort_order)
SELECT
  lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
    substr(lower(hex(randomblob(2))), 2) || '-' ||
    substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' ||
    lower(hex(randomblob(6))),
  'DEFAULT',
  '默认项目集',
  '迁移时为没有批次的项目建立',
  COALESCE((SELECT MAX(sort_order) FROM project_set), 0) + 1
WHERE EXISTS (SELECT 1 FROM project WHERE batch_id IS NULL)
  AND NOT EXISTS (SELECT 1 FROM project_set WHERE code = 'DEFAULT');
UPDATE project SET batch_id = (SELECT id FROM project_set WHERE code = 'DEFAULT')
WHERE batch_id IS NULL;
CREATE TABLE project_new (
  id                    TEXT PRIMARY KEY,
  project_code          TEXT NOT NULL UNIQUE,
  name                  TEXT NOT NULL,
  description           TEXT,
  dept_code             TEXT NOT NULL,
  industry_code         TEXT NOT NULL,
  owner_id              TEXT NOT NULL REFERENCES sys_user(id),
  current_stage_code    TEXT REFERENCES stage_definition(stage_code),
  visibility_scope      TEXT NOT NULL DEFAULT 'PUBLIC_INTERNAL' CHECK (visibility_scope IN ('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED')),
  project_set_id        TEXT NOT NULL REFERENCES project_set(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO project_new (
  id, project_code, name, description, dept_code, industry_code, owner_id,
  current_stage_code, visibility_scope, project_set_id, created_at, updated_at
)
SELECT
  id, project_code, name, description, dept_code, industry_code, owner_id,
  current_stage_code, visibility_scope, batch_id, created_at, updated_at
FROM project;
DROP TABLE project;
ALTER TABLE project_new RENAME TO project;
CREATE INDEX IF NOT EXISTS idx_project_dept ON project (dept_code);
CREATE INDEX IF NOT EXISTS idx_project_set ON project (project_set_id);
-- 已保存的看板分析：范围里的 batchId 改称 projectSetId（范围键按位置拼接，不变）
UPDATE dashboard_analysis
SET scope_json = json_remove(
  json_set(scope_json, '$.projectSetId', json_extract(scope_json, '$.batchId')),
  '$.batchId'
)
WHERE json_type(scope_json, '$.batchId') IS NOT NULL;
