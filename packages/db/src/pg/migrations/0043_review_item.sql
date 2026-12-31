-- 2026-12-31：消除 activity 与 task_item 双写，收口为 review_item，退役 activity 与 review_activity_spec（DOC-06 §3.29）。
-- 1. 新建 review_item（合并原 activity 的评审项核心列与 review_activity_spec.rubric_baseline_id）
-- 2. 迁移存量评审项；非空旧 materials_json 写入归档审计说明
-- 3. review_execution.activity_id -> review_item_id（保留 3 条分支链表部分唯一索引与外键 ON DELETE RESTRICT）
-- 4. review_session_item.activity_id -> review_item_id（外键 ON DELETE CASCADE）
-- 5. 删除旧表 review_activity_spec 与 activity

CREATE TABLE IF NOT EXISTS review_item (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id             UUID NOT NULL REFERENCES review(id) ON DELETE CASCADE,
  task_id               UUID REFERENCES task(id) ON DELETE SET NULL,
  project_id            UUID NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
  rubric_baseline_id    UUID REFERENCES rubric_baseline(id),
  status                VARCHAR(24) NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'IN_PROGRESS', 'PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL', 'CLOSED')),
  current_execution_id  UUID,
  created_by            UUID NOT NULL REFERENCES sys_user(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (review_id, project_id)
);

-- 归档旧 activity 中非空的 materials_json（若有）
INSERT INTO business_audit_log
  (trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot, created_at)
SELECT
  'migration-0043',
  a.created_by,
  'SYSTEM',
  'LEGACY_ACTIVITY_MATERIALS_ARCHIVED',
  'PROJECT',
  a.project_id::text,
  '退役旧 activity 表：归档旧材料说明快照',
  jsonb_build_object('activityId', a.id, 'title', a.title, 'materials', a.materials_json),
  a.updated_at
FROM activity a
WHERE a.materials_json IS NOT NULL AND a.materials_json <> '[]'::jsonb;

INSERT INTO review_item
  (id, review_id, task_id, project_id, rubric_baseline_id, status, current_execution_id, created_by, created_at, updated_at)
SELECT
  a.id,
  a.review_id,
  r.task_id,
  a.project_id,
  s.rubric_baseline_id,
  a.status,
  a.current_execution_id,
  a.created_by,
  a.created_at,
  a.updated_at
FROM activity a
JOIN review r ON r.id = a.review_id
LEFT JOIN review_activity_spec s ON s.activity_id = a.id
WHERE a.activity_type = 'REVIEW' AND a.review_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_review_item_project ON review_item (project_id);
CREATE INDEX IF NOT EXISTS idx_review_item_review ON review_item (review_id);
CREATE INDEX IF NOT EXISTS idx_review_item_task_project ON review_item (task_id, project_id);

-- 迁移 review_execution.activity_id -> review_item_id
DELETE FROM review_execution WHERE activity_id NOT IN (SELECT id FROM review_item);

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'review_execution'::regclass AND contype = 'f'
      AND confrelid = 'activity'::regclass
  LOOP
    EXECUTE format('ALTER TABLE review_execution DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE review_execution RENAME COLUMN activity_id TO review_item_id;
ALTER TABLE review_execution
  ADD CONSTRAINT fk_review_execution_review_item
  FOREIGN KEY (review_item_id) REFERENCES review_item(id) ON DELETE RESTRICT;

DROP INDEX IF EXISTS idx_exec_activity_order;
CREATE INDEX IF NOT EXISTS idx_exec_review_item_order
  ON review_execution (review_item_id, sequence_no, depth, created_at);

-- 迁移 review_session_item.activity_id -> review_item_id
DELETE FROM review_session_item WHERE activity_id NOT IN (SELECT id FROM review_item);

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'review_session_item'::regclass AND contype = 'f'
      AND confrelid = 'activity'::regclass
  LOOP
    EXECUTE format('ALTER TABLE review_session_item DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE review_session_item RENAME COLUMN activity_id TO review_item_id;
ALTER TABLE review_session_item
  ADD CONSTRAINT fk_review_session_item_review_item
  FOREIGN KEY (review_item_id) REFERENCES review_item(id) ON DELETE CASCADE;

DROP INDEX IF EXISTS idx_review_session_item_activity;
CREATE INDEX IF NOT EXISTS idx_review_session_item_review_item
  ON review_session_item (review_item_id);

DROP TABLE IF EXISTS review_activity_spec;
DROP TABLE IF EXISTS activity;
