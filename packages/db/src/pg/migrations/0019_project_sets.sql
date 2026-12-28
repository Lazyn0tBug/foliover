-- 2026-12-29：项目批次升格为项目集，每个项目必属一个项目集（规则见 DOC-02 §4.1、§7.2，结构见 DOC-06 §3.11）。
-- 没有批次的项目迁入新建的「默认项目集」（编码 DEFAULT）；project.project_set_id 改为必填。
ALTER TABLE project_batch RENAME TO project_set;
ALTER TABLE project_set RENAME COLUMN batch_code TO code;
INSERT INTO project_set (code, name, description, sort_order)
SELECT 'DEFAULT', '默认项目集', '迁移时为没有批次的项目建立', COALESCE((SELECT MAX(sort_order) FROM project_set), 0) + 1
WHERE EXISTS (SELECT 1 FROM project WHERE batch_id IS NULL)
  AND NOT EXISTS (SELECT 1 FROM project_set WHERE code = 'DEFAULT');
UPDATE project SET batch_id = (SELECT id FROM project_set WHERE code = 'DEFAULT')
WHERE batch_id IS NULL;
ALTER TABLE project RENAME COLUMN batch_id TO project_set_id;
ALTER TABLE project ALTER COLUMN project_set_id SET NOT NULL;
ALTER INDEX IF EXISTS idx_project_batch RENAME TO idx_project_set;
-- 已保存的看板分析：范围里的 batchId 改称 projectSetId（范围键按位置拼接，不变）
UPDATE dashboard_analysis
SET scope_json = (scope_json - 'batchId') || jsonb_build_object('projectSetId', scope_json -> 'batchId')
WHERE scope_json ? 'batchId';
