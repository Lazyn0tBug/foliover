-- foliover:foreign-keys-off
-- 2026-12-29：研发阶段改为固定的五个环节（立项、日常管理、初验、终验、交付），项目的当前环节与结局
-- 由推出得到（规则见 DOC-02 §4.1、§7.1，结构见 DOC-06 §3.12）。
-- 原阶段按编码并入：立项、终验不变；初验（PRE_ACCEPTANCE）并入初验；设计、研发与其他自定义阶段
-- 并入日常管理。stage_definition 只保留五行，作为各表环节编码的外键参照，不再维护。
-- 项目的手工当前阶段（current_stage_code）与阶段的项目状态名称一并删除。
CREATE TEMP TABLE stage_map AS
SELECT stage_code AS old_code,
  CASE stage_code
    WHEN 'INITIATION' THEN 'INITIATION'
    WHEN 'PRE_ACCEPTANCE' THEN 'INITIAL_ACCEPTANCE'
    WHEN 'INITIAL_ACCEPTANCE' THEN 'INITIAL_ACCEPTANCE'
    WHEN 'FINAL_ACCEPTANCE' THEN 'FINAL_ACCEPTANCE'
    WHEN 'DELIVERY' THEN 'DELIVERY'
    ELSE 'DAILY'
  END AS new_code
FROM stage_definition;

CREATE TABLE stage_definition_new (
  stage_code            TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  sort_order            INTEGER NOT NULL UNIQUE
);
INSERT INTO stage_definition_new (stage_code, name, sort_order) VALUES
  ('INITIATION', '立项', 1),
  ('DAILY', '日常管理', 2),
  ('INITIAL_ACCEPTANCE', '初验', 3),
  ('FINAL_ACCEPTANCE', '终验', 4),
  ('DELIVERY', '交付', 5);
DROP TABLE stage_definition;
ALTER TABLE stage_definition_new RENAME TO stage_definition;

UPDATE review_kind SET stage_code = (SELECT new_code FROM stage_map WHERE old_code = review_kind.stage_code)
WHERE stage_code IN (SELECT old_code FROM stage_map);
UPDATE review SET stage_code = (SELECT new_code FROM stage_map WHERE old_code = review.stage_code)
WHERE stage_code IN (SELECT old_code FROM stage_map);
UPDATE activity SET stage_code = (SELECT new_code FROM stage_map WHERE old_code = activity.stage_code)
WHERE stage_code IN (SELECT old_code FROM stage_map);
UPDATE activity SET
  stage_name = (SELECT name FROM stage_definition s WHERE s.stage_code = activity.stage_code),
  stage_order = (SELECT sort_order FROM stage_definition s WHERE s.stage_code = activity.stage_code);

-- 已保存的看板分析：范围里的阶段编码换成环节编码，范围键随之重写
UPDATE dashboard_analysis
SET scope_json = json_set(scope_json, '$.stageCode',
  (SELECT new_code FROM stage_map WHERE old_code = upper(json_extract(scope_json, '$.stageCode'))))
WHERE scope_type = 'OVERVIEW'
  AND upper(json_extract(scope_json, '$.stageCode')) IN (SELECT old_code FROM stage_map);
UPDATE dashboard_analysis
SET scope_key = 'OVERVIEW:' ||
  COALESCE(NULLIF(json_extract(scope_json, '$.projectSetId'), ''), '-') || ':' ||
  COALESCE(upper(NULLIF(json_extract(scope_json, '$.stageCode'), '')), '-') || ':' ||
  COALESCE(NULLIF(json_extract(scope_json, '$.reviewId'), ''), '-')
WHERE scope_type = 'OVERVIEW';

CREATE TABLE project_new (
  id                    TEXT PRIMARY KEY,
  project_code          TEXT NOT NULL UNIQUE,
  name                  TEXT NOT NULL,
  description           TEXT,
  dept_code             TEXT NOT NULL,
  industry_code         TEXT NOT NULL,
  owner_id              TEXT NOT NULL REFERENCES sys_user(id),
  visibility_scope      TEXT NOT NULL DEFAULT 'PUBLIC_INTERNAL' CHECK (visibility_scope IN ('PUBLIC_INTERNAL', 'DEPT_ONLY', 'RESTRICTED')),
  project_set_id        TEXT NOT NULL REFERENCES project_set(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO project_new (
  id, project_code, name, description, dept_code, industry_code, owner_id,
  visibility_scope, project_set_id, created_at, updated_at
)
SELECT
  id, project_code, name, description, dept_code, industry_code, owner_id,
  visibility_scope, project_set_id, created_at, updated_at
FROM project;
DROP TABLE project;
ALTER TABLE project_new RENAME TO project;
CREATE INDEX IF NOT EXISTS idx_project_dept ON project (dept_code);
CREATE INDEX IF NOT EXISTS idx_project_set ON project (project_set_id);
DROP TABLE stage_map;
