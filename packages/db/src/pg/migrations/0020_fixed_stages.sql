-- 2026-12-29：研发阶段改为固定的五个环节（立项、日常管理、初验、终验、交付），项目的当前环节与结局
-- 由推出得到（规则见 DOC-02 §4.1、§7.1，结构见 DOC-06 §3.12）。
-- 原阶段按编码并入：立项、终验不变；初验（PRE_ACCEPTANCE）并入初验；设计、研发与其他自定义阶段
-- 并入日常管理。stage_definition 只保留五行，作为各表环节编码的外键参照，不再维护。
-- 项目的手工当前阶段（current_stage_code）与阶段的项目状态名称一并删除。
CREATE TEMP TABLE stage_map ON COMMIT DROP AS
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

ALTER TABLE project DROP COLUMN IF EXISTS current_stage_code;
DROP INDEX IF EXISTS uq_stage_def_order;
INSERT INTO stage_definition (stage_code, name, sort_order, is_active, revision)
VALUES
  ('INITIATION', '立项', 101, TRUE, 1),
  ('DAILY', '日常管理', 102, TRUE, 1),
  ('INITIAL_ACCEPTANCE', '初验', 103, TRUE, 1),
  ('FINAL_ACCEPTANCE', '终验', 104, TRUE, 1),
  ('DELIVERY', '交付', 105, TRUE, 1)
ON CONFLICT (stage_code) DO NOTHING;

UPDATE review_kind k SET stage_code = m.new_code FROM stage_map m WHERE m.old_code = k.stage_code;
UPDATE review r SET stage_code = m.new_code FROM stage_map m WHERE m.old_code = r.stage_code;
UPDATE activity a SET stage_code = m.new_code FROM stage_map m WHERE m.old_code = a.stage_code;

DELETE FROM stage_definition
WHERE stage_code NOT IN ('INITIATION', 'DAILY', 'INITIAL_ACCEPTANCE', 'FINAL_ACCEPTANCE', 'DELIVERY');
UPDATE stage_definition SET
  name = CASE stage_code
    WHEN 'INITIATION' THEN '立项' WHEN 'DAILY' THEN '日常管理' WHEN 'INITIAL_ACCEPTANCE' THEN '初验'
    WHEN 'FINAL_ACCEPTANCE' THEN '终验' ELSE '交付' END,
  sort_order = CASE stage_code
    WHEN 'INITIATION' THEN 1 WHEN 'DAILY' THEN 2 WHEN 'INITIAL_ACCEPTANCE' THEN 3
    WHEN 'FINAL_ACCEPTANCE' THEN 4 ELSE 5 END;
ALTER TABLE stage_definition
  DROP COLUMN is_active,
  DROP COLUMN revision,
  DROP COLUMN project_status_label,
  DROP COLUMN updated_by,
  DROP COLUMN updated_at;
ALTER TABLE stage_definition ADD CONSTRAINT uq_stage_definition_order UNIQUE (sort_order);

UPDATE activity a SET stage_name = s.name, stage_order = s.sort_order
FROM stage_definition s WHERE s.stage_code = a.stage_code;

-- 已保存的看板分析：范围里的阶段编码换成环节编码，范围键随之重写
UPDATE dashboard_analysis d
SET scope_json = jsonb_set(d.scope_json, '{stageCode}', to_jsonb(m.new_code))
FROM stage_map m
WHERE d.scope_type = 'OVERVIEW' AND upper(d.scope_json ->> 'stageCode') = m.old_code;
UPDATE dashboard_analysis
SET scope_key = 'OVERVIEW:' ||
  COALESCE(NULLIF(scope_json ->> 'projectSetId', ''), '-') || ':' ||
  COALESCE(upper(NULLIF(scope_json ->> 'stageCode', '')), '-') || ':' ||
  COALESCE(NULLIF(scope_json ->> 'reviewId', ''), '-')
WHERE scope_type = 'OVERVIEW';
