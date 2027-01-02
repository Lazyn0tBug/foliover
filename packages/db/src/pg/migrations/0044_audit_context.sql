-- 业务进展审计归属上下文与历史数据回填（DOC-06 §3）
ALTER TABLE business_audit_log ADD COLUMN IF NOT EXISTS project_set_id TEXT;
ALTER TABLE business_audit_log ADD COLUMN IF NOT EXISTS project_id TEXT;

-- 迁移内临时摘除只增不改触发器以完成一次性历史回填，回填后立即重建
DROP TRIGGER IF EXISTS trg_audit_no_update ON business_audit_log;

UPDATE business_audit_log
SET project_set_id = target_id
WHERE target_type = 'PROJECT_SET' AND project_set_id IS NULL;

UPDATE business_audit_log a
SET project_id = a.target_id,
    project_set_id = COALESCE(
      a.project_set_id,
      (SELECT p.project_set_id::text FROM project p WHERE p.id::text = a.target_id)
    )
WHERE a.target_type = 'PROJECT' AND a.project_id IS NULL;

UPDATE business_audit_log a
SET project_set_id = (SELECT t.project_set_id::text FROM task t WHERE t.id::text = a.target_id)
WHERE a.target_type IN ('PROJECT_SET_TASK', 'MATERIAL_LIST', 'CHECK_TASK')
  AND a.project_set_id IS NULL;

UPDATE business_audit_log a
SET project_set_id = (
      SELECT t.project_set_id::text
      FROM meta_task m
      JOIN task t ON t.id = m.task_id
      WHERE m.id::text = a.target_id
    ),
    project_id = COALESCE(a.project_id, NULLIF(a.diff_snapshot->>'projectId', ''))
WHERE a.target_type = 'META_TASK' AND a.project_set_id IS NULL;

UPDATE business_audit_log a
SET project_set_id = (
      SELECT t.project_set_id::text
      FROM task t
      WHERE t.id::text = split_part(a.target_id, ':', 1)
    ),
    project_id = COALESCE(
      a.project_id,
      NULLIF(a.diff_snapshot->>'projectId', ''),
      CASE WHEN position(':' IN a.target_id) > 0 THEN NULLIF(split_part(a.target_id, ':', 2), '') ELSE NULL END
    )
WHERE a.target_type = 'TASK_ITEM' AND a.project_set_id IS NULL;

UPDATE business_audit_log a
SET project_set_id = (
      SELECT t.project_set_id::text
      FROM review r
      JOIN task t ON t.id = r.task_id
      WHERE r.id::text = a.target_id
    )
WHERE a.target_type = 'REVIEW' AND a.project_set_id IS NULL;

UPDATE business_audit_log a
SET project_set_id = (
      SELECT t.project_set_id::text
      FROM review_session s
      JOIN review r ON r.id = s.review_id
      JOIN task t ON t.id = r.task_id
      WHERE s.id::text = a.target_id
    )
WHERE a.target_type = 'REVIEW_SESSION' AND a.project_set_id IS NULL;

UPDATE business_audit_log a
SET project_id = (
      SELECT ri.project_id::text
      FROM review_execution e
      JOIN review_item ri ON ri.id = e.review_item_id
      WHERE e.id::text = a.target_id
    ),
    project_set_id = (
      SELECT p.project_set_id::text
      FROM review_execution e
      JOIN review_item ri ON ri.id = e.review_item_id
      JOIN project p ON p.id = ri.project_id
      WHERE e.id::text = a.target_id
    )
WHERE a.target_type IN ('REVIEW_EXECUTION', 'REVIEW_ROUND') AND a.project_id IS NULL;

UPDATE business_audit_log a
SET project_id = (
      SELECT ri.project_id::text
      FROM review_submission s
      JOIN review_execution e ON e.id = s.execution_id
      JOIN review_item ri ON ri.id = e.review_item_id
      WHERE s.id::text = a.target_id
    ),
    project_set_id = (
      SELECT p.project_set_id::text
      FROM review_submission s
      JOIN review_execution e ON e.id = s.execution_id
      JOIN review_item ri ON ri.id = e.review_item_id
      JOIN project p ON p.id = ri.project_id
      WHERE s.id::text = a.target_id
    )
WHERE a.target_type = 'REVIEW_SUBMISSION' AND a.project_id IS NULL;

UPDATE business_audit_log a
SET project_set_id = (
      SELECT t.project_set_id::text
      FROM review_assignment ra
      JOIN review r ON r.id = ra.source_id
      JOIN task t ON t.id = r.task_id
      WHERE ra.id::text = a.target_id AND ra.source_type = 'REVIEW'
    )
WHERE a.target_type = 'TASK' AND a.project_set_id IS NULL;

UPDATE business_audit_log a
SET project_id = (SELECT m.project_id::text FROM material m WHERE m.id::text = a.target_id),
    project_set_id = (
      SELECT p.project_set_id::text
      FROM material m
      JOIN project p ON p.id = m.project_id
      WHERE m.id::text = a.target_id
    )
WHERE a.target_type = 'MATERIAL' AND a.project_id IS NULL;

UPDATE business_audit_log a
SET project_set_id = (
      SELECT t.project_set_id::text
      FROM check_round cr
      JOIN task t ON t.id = cr.task_id
      WHERE cr.id::text = a.target_id
    )
WHERE a.target_type = 'CHECK_ROUND' AND a.project_set_id IS NULL;

UPDATE business_audit_log a
SET project_id = (SELECT rec.project_id::text FROM check_record rec WHERE rec.id::text = a.target_id),
    project_set_id = (
      SELECT p.project_set_id::text
      FROM check_record rec
      JOIN project p ON p.id = rec.project_id
      WHERE rec.id::text = a.target_id
    )
WHERE a.target_type = 'CHECK_RECORD' AND a.project_id IS NULL;

UPDATE business_audit_log a
SET project_id = (SELECT cl.project_id::text FROM capability_list cl WHERE cl.id::text = a.target_id),
    project_set_id = (
      SELECT p.project_set_id::text
      FROM capability_list cl
      JOIN project p ON p.id = cl.project_id
      WHERE cl.id::text = a.target_id
    )
WHERE a.target_type = 'CAPABILITY_LIST' AND a.project_id IS NULL;

UPDATE business_audit_log a
SET project_id = (
      SELECT cl.project_id::text
      FROM capability_list_entry cle
      JOIN capability_list cl ON cl.id = cle.list_id
      WHERE cle.id::text = a.target_id
    ),
    project_set_id = (
      SELECT p.project_set_id::text
      FROM capability_list_entry cle
      JOIN capability_list cl ON cl.id = cle.list_id
      JOIN project p ON p.id = cl.project_id
      WHERE cle.id::text = a.target_id
    )
WHERE a.target_type = 'CAPABILITY_LIST_ENTRY' AND a.project_id IS NULL;

UPDATE business_audit_log a
SET project_id = (SELECT c.source_project_id::text FROM capability c WHERE c.id::text = a.target_id),
    project_set_id = (
      SELECT p.project_set_id::text
      FROM capability c
      JOIN project p ON p.id = c.source_project_id
      WHERE c.id::text = a.target_id
    )
WHERE a.target_type = 'CAPABILITY' AND a.project_id IS NULL;

UPDATE business_audit_log a
SET project_id = (SELECT ac.source_project_id::text FROM achievement ac WHERE ac.id::text = a.target_id),
    project_set_id = (
      SELECT p.project_set_id::text
      FROM achievement ac
      JOIN project p ON p.id = ac.source_project_id
      WHERE ac.id::text = a.target_id
    )
WHERE a.target_type = 'ACHIEVEMENT' AND a.project_id IS NULL;

-- 兜底：从 diff_snapshot 补全未能通过目标表反查到的归属上下文
UPDATE business_audit_log
SET project_id = NULLIF(diff_snapshot->>'projectId', '')
WHERE project_id IS NULL AND NULLIF(diff_snapshot->>'projectId', '') IS NOT NULL;

UPDATE business_audit_log a
SET project_set_id = COALESCE(
      (SELECT p.project_set_id::text FROM project p WHERE p.id::text = a.project_id),
      NULLIF(a.diff_snapshot->>'projectSetId', '')
    )
WHERE a.project_set_id IS NULL;

-- 立即重建不可篡改触发器
CREATE TRIGGER trg_audit_no_update
  BEFORE UPDATE ON business_audit_log
  FOR EACH ROW EXECUTE FUNCTION foliover_abort_audit_mutation();

CREATE INDEX IF NOT EXISTS idx_audit_project_set_time
  ON business_audit_log (project_set_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_project_time
  ON business_audit_log (project_id, created_at DESC, id DESC);
