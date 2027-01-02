-- 本体对齐的事务事实存储与通知同源挂靠（DOC-04 §5.3、DOC-06 §3）
ALTER TABLE business_audit_log ADD COLUMN IF NOT EXISTS ontology_action TEXT;
ALTER TABLE business_audit_log ADD COLUMN IF NOT EXISTS object_type TEXT;
ALTER TABLE business_audit_log ADD COLUMN IF NOT EXISTS task_id TEXT;
ALTER TABLE business_audit_log ADD COLUMN IF NOT EXISTS fact_json JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE sys_notification ADD COLUMN IF NOT EXISTS event_id BIGINT;

CREATE INDEX IF NOT EXISTS idx_audit_task_id
  ON business_audit_log (task_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_ontology_action
  ON business_audit_log (ontology_action, id DESC);
CREATE INDEX IF NOT EXISTS idx_notification_event_id
  ON sys_notification (event_id);
