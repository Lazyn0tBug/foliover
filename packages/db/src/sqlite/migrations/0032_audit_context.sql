-- 业务进展审计归属上下文与历史数据回填（DOC-06 §3）
ALTER TABLE business_audit_log ADD COLUMN project_set_id TEXT;
ALTER TABLE business_audit_log ADD COLUMN project_id TEXT;

-- 迁移内临时摘除只增不改触发器以完成一次性历史回填，回填后立即重建
DROP TRIGGER IF EXISTS trg_audit_no_update;

UPDATE business_audit_log
SET project_set_id = target_id
WHERE target_type = 'PROJECT_SET' AND project_set_id IS NULL;

UPDATE business_audit_log
SET project_id = target_id,
    project_set_id = COALESCE(
      project_set_id,
      (SELECT p.project_set_id FROM project p WHERE p.id = business_audit_log.target_id)
    )
WHERE target_type = 'PROJECT' AND project_id IS NULL;

UPDATE business_audit_log
SET project_set_id = (SELECT t.project_set_id FROM task t WHERE t.id = business_audit_log.target_id)
WHERE target_type IN ('PROJECT_SET_TASK', 'MATERIAL_LIST', 'CHECK_TASK')
  AND project_set_id IS NULL;

UPDATE business_audit_log
SET project_set_id = (
      SELECT t.project_set_id
      FROM meta_task m
      JOIN task t ON t.id = m.task_id
      WHERE m.id = business_audit_log.target_id
    ),
    project_id = COALESCE(project_id, json_extract(diff_snapshot, '$.projectId'))
WHERE target_type = 'META_TASK' AND project_set_id IS NULL;

UPDATE business_audit_log
SET project_set_id = (
      SELECT t.project_set_id
      FROM task t
      WHERE t.id = CASE
        WHEN instr(business_audit_log.target_id, ':') > 0
          THEN substr(business_audit_log.target_id, 1, instr(business_audit_log.target_id, ':') - 1)
        ELSE business_audit_log.target_id
      END
    ),
    project_id = COALESCE(
      project_id,
      json_extract(diff_snapshot, '$.projectId'),
      CASE
        WHEN instr(business_audit_log.target_id, ':') > 0
          THEN substr(business_audit_log.target_id, instr(business_audit_log.target_id, ':') + 1)
        ELSE NULL
      END
    )
WHERE target_type = 'TASK_ITEM' AND project_set_id IS NULL;

UPDATE business_audit_log
SET project_set_id = (
      SELECT t.project_set_id
      FROM review r
      JOIN task t ON t.id = r.task_id
      WHERE r.id = business_audit_log.target_id
    )
WHERE target_type = 'REVIEW' AND project_set_id IS NULL;

UPDATE business_audit_log
SET project_set_id = (
      SELECT t.project_set_id
      FROM review_session s
      JOIN review r ON r.id = s.review_id
      JOIN task t ON t.id = r.task_id
      WHERE s.id = business_audit_log.target_id
    )
WHERE target_type = 'REVIEW_SESSION' AND project_set_id IS NULL;

UPDATE business_audit_log
SET project_id = (
      SELECT ri.project_id
      FROM review_execution e
      JOIN review_item ri ON ri.id = e.review_item_id
      WHERE e.id = business_audit_log.target_id
    ),
    project_set_id = (
      SELECT p.project_set_id
      FROM review_execution e
      JOIN review_item ri ON ri.id = e.review_item_id
      JOIN project p ON p.id = ri.project_id
      WHERE e.id = business_audit_log.target_id
    )
WHERE target_type IN ('REVIEW_EXECUTION', 'REVIEW_ROUND') AND project_id IS NULL;

UPDATE business_audit_log
SET project_id = (
      SELECT ri.project_id
      FROM review_submission s
      JOIN review_execution e ON e.id = s.execution_id
      JOIN review_item ri ON ri.id = e.review_item_id
      WHERE s.id = business_audit_log.target_id
    ),
    project_set_id = (
      SELECT p.project_set_id
      FROM review_submission s
      JOIN review_execution e ON e.id = s.execution_id
      JOIN review_item ri ON ri.id = e.review_item_id
      JOIN project p ON p.id = ri.project_id
      WHERE s.id = business_audit_log.target_id
    )
WHERE target_type = 'REVIEW_SUBMISSION' AND project_id IS NULL;

UPDATE business_audit_log
SET project_set_id = (
      SELECT t.project_set_id
      FROM review_assignment ra
      JOIN review r ON r.id = ra.source_id
      JOIN task t ON t.id = r.task_id
      WHERE ra.id = business_audit_log.target_id AND ra.source_type = 'REVIEW'
    )
WHERE target_type = 'TASK' AND project_set_id IS NULL;

UPDATE business_audit_log
SET project_id = (SELECT m.project_id FROM material m WHERE m.id = business_audit_log.target_id),
    project_set_id = (
      SELECT p.project_set_id
      FROM material m
      JOIN project p ON p.id = m.project_id
      WHERE m.id = business_audit_log.target_id
    )
WHERE target_type = 'MATERIAL' AND project_id IS NULL;

UPDATE business_audit_log
SET project_set_id = (
      SELECT t.project_set_id
      FROM check_round cr
      JOIN task t ON t.id = cr.task_id
      WHERE cr.id = business_audit_log.target_id
    )
WHERE target_type = 'CHECK_ROUND' AND project_set_id IS NULL;

UPDATE business_audit_log
SET project_id = (SELECT rec.project_id FROM check_record rec WHERE rec.id = business_audit_log.target_id),
    project_set_id = (
      SELECT p.project_set_id
      FROM check_record rec
      JOIN project p ON p.id = rec.project_id
      WHERE rec.id = business_audit_log.target_id
    )
WHERE target_type = 'CHECK_RECORD' AND project_id IS NULL;

UPDATE business_audit_log
SET project_id = (SELECT cl.project_id FROM capability_list cl WHERE cl.id = business_audit_log.target_id),
    project_set_id = (
      SELECT p.project_set_id
      FROM capability_list cl
      JOIN project p ON p.id = cl.project_id
      WHERE cl.id = business_audit_log.target_id
    )
WHERE target_type = 'CAPABILITY_LIST' AND project_id IS NULL;

UPDATE business_audit_log
SET project_id = (
      SELECT cl.project_id
      FROM capability_list_entry cle
      JOIN capability_list cl ON cl.id = cle.list_id
      WHERE cle.id = business_audit_log.target_id
    ),
    project_set_id = (
      SELECT p.project_set_id
      FROM capability_list_entry cle
      JOIN capability_list cl ON cl.id = cle.list_id
      JOIN project p ON p.id = cl.project_id
      WHERE cle.id = business_audit_log.target_id
    )
WHERE target_type = 'CAPABILITY_LIST_ENTRY' AND project_id IS NULL;

UPDATE business_audit_log
SET project_id = (SELECT c.source_project_id FROM capability c WHERE c.id = business_audit_log.target_id),
    project_set_id = (
      SELECT p.project_set_id
      FROM capability c
      JOIN project p ON p.id = c.source_project_id
      WHERE c.id = business_audit_log.target_id
    )
WHERE target_type = 'CAPABILITY' AND project_id IS NULL;

UPDATE business_audit_log
SET project_id = (SELECT a.source_project_id FROM achievement a WHERE a.id = business_audit_log.target_id),
    project_set_id = (
      SELECT p.project_set_id
      FROM achievement a
      JOIN project p ON p.id = a.source_project_id
      WHERE a.id = business_audit_log.target_id
    )
WHERE target_type = 'ACHIEVEMENT' AND project_id IS NULL;

-- 兜底：从 diff_snapshot 补全未能通过目标表反查到的归属上下文
UPDATE business_audit_log
SET project_id = json_extract(diff_snapshot, '$.projectId')
WHERE project_id IS NULL
  AND json_valid(diff_snapshot)
  AND typeof(json_extract(diff_snapshot, '$.projectId')) = 'text'
  AND json_extract(diff_snapshot, '$.projectId') <> '';

UPDATE business_audit_log
SET project_set_id = COALESCE(
      (SELECT p.project_set_id FROM project p WHERE p.id = business_audit_log.project_id),
      CASE
        WHEN json_valid(diff_snapshot)
          AND typeof(json_extract(diff_snapshot, '$.projectSetId')) = 'text'
          AND json_extract(diff_snapshot, '$.projectSetId') <> ''
          THEN json_extract(diff_snapshot, '$.projectSetId')
        ELSE NULL
      END
    )
WHERE project_set_id IS NULL;

-- 立即重建不可篡改触发器
CREATE TRIGGER IF NOT EXISTS trg_audit_no_update
BEFORE UPDATE ON business_audit_log
BEGIN
  SELECT RAISE(ABORT, 'business_audit_log is strictly append-only');
END;

CREATE INDEX IF NOT EXISTS idx_audit_project_set_time
  ON business_audit_log (project_set_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_project_time
  ON business_audit_log (project_id, created_at DESC, id DESC);
