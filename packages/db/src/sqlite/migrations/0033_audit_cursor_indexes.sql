-- 对齐游标分页查询（WHERE project_set_id/project_id = ? AND id < ? ORDER BY id DESC）的复合索引
CREATE INDEX IF NOT EXISTS idx_audit_project_set_id
  ON business_audit_log (project_set_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_project_id
  ON business_audit_log (project_id, id DESC);
