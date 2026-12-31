-- foliover:foreign-keys-off
-- 2026-12-31：消除 activity 与 task_item 双写，收口为 review_item，退役 activity 与 review_activity_spec（DOC-06 §3.29）。
-- 1. 新建 review_item（合并原 activity 的评审项核心列与 review_activity_spec.rubric_baseline_id）
-- 2. 迁移存量评审项；非空旧 materials_json 写入归档审计说明
-- 3. review_execution.activity_id -> review_item_id（保留 3 条分支链表部分唯一索引与外键 ON DELETE RESTRICT）
-- 4. review_session_item.activity_id -> review_item_id（外键 ON DELETE CASCADE）
-- 5. 删除旧表 review_activity_spec 与 activity

CREATE TABLE IF NOT EXISTS review_item (
  id                    TEXT PRIMARY KEY,
  review_id             TEXT NOT NULL REFERENCES review(id) ON DELETE CASCADE,
  task_id               TEXT REFERENCES task(id) ON DELETE SET NULL,
  project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE RESTRICT,
  rubric_baseline_id    TEXT REFERENCES rubric_baseline(id),
  status                TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING', 'IN_PROGRESS', 'PASSED', 'FAILED_RETRYABLE', 'FAILED_FINAL', 'CLOSED')),
  current_execution_id  TEXT,
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (review_id, project_id)
);

-- 归档旧 activity 中非空的 materials_json（若有）
INSERT INTO business_audit_log
  (id, trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot, created_at)
SELECT
  lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
  substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
  substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
  'migration-0031',
  a.created_by,
  'SYSTEM',
  'LEGACY_ACTIVITY_MATERIALS_ARCHIVED',
  'PROJECT',
  a.project_id,
  '退役旧 activity 表：归档旧材料说明快照',
  json_object('activityId', a.id, 'title', a.title, 'materials', json(a.materials_json)),
  a.updated_at
FROM activity a
WHERE a.materials_json IS NOT NULL AND a.materials_json <> '[]' AND a.materials_json <> '';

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

-- 重建 review_execution：activity_id -> review_item_id，外键指向 review_item(id) ON DELETE RESTRICT
CREATE TABLE review_execution_new (
  id                         TEXT PRIMARY KEY,
  review_item_id             TEXT NOT NULL REFERENCES review_item(id) ON DELETE RESTRICT,
  parent_execution_id        TEXT REFERENCES review_execution_new(id),
  depth                      INTEGER NOT NULL CHECK (depth >= 1),
  sequence_no                INTEGER NOT NULL CHECK (sequence_no >= 1),
  lifecycle_status           TEXT NOT NULL DEFAULT 'PREPARING'
                             CHECK (lifecycle_status IN ('PREPARING', 'SCORING', 'COMPLETED')),
  outcome                    TEXT CHECK (outcome IS NULL OR outcome IN ('PASSED', 'FAILED')),
  is_revoked                 INTEGER NOT NULL DEFAULT 0 CHECK (is_revoked IN (0, 1)),
  revoke_reason              TEXT,
  revoked_by                 TEXT REFERENCES sys_user(id),
  revoked_at                 TEXT,
  rubric_baseline_id         TEXT REFERENCES rubric_baseline(id),
  rubric_snapshot_json       TEXT NOT NULL,
  sop_snapshot               TEXT NOT NULL DEFAULT '',
  materials_snapshot_json    TEXT NOT NULL DEFAULT '[]',
  score_cap                  REAL,
  submitted_expert_count     INTEGER,
  total_score                REAL,
  final_score                REAL,
  is_capped                  INTEGER,
  overall_score_json         TEXT,
  summary_comment            TEXT,
  completed_by               TEXT REFERENCES sys_user(id),
  completed_at               TEXT,
  created_by                 TEXT NOT NULL REFERENCES sys_user(id),
  created_at                 TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at                 TEXT NOT NULL DEFAULT (datetime('now')),
  confirm_basis              TEXT CHECK (confirm_basis IS NULL OR confirm_basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED')),
  confirm_material_refs_json TEXT NOT NULL DEFAULT '[]',
  confirm_note               TEXT,
  confirmed_by               TEXT REFERENCES sys_user(id),
  confirmed_at               TEXT,
  CHECK (is_revoked = 0 OR (lifecycle_status = 'COMPLETED' AND revoke_reason IS NOT NULL)),
  CHECK (lifecycle_status <> 'COMPLETED' OR outcome IS NOT NULL)
);

INSERT INTO review_execution_new (
  id, review_item_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome,
  is_revoked, revoke_reason, revoked_by, revoked_at, rubric_baseline_id, rubric_snapshot_json,
  sop_snapshot, materials_snapshot_json, score_cap, submitted_expert_count, total_score,
  final_score, is_capped, overall_score_json, summary_comment, completed_by, completed_at,
  created_by, created_at, updated_at, confirm_basis, confirm_material_refs_json, confirm_note,
  confirmed_by, confirmed_at
)
SELECT
  e.id, e.activity_id, e.parent_execution_id, e.depth, e.sequence_no, e.lifecycle_status, e.outcome,
  e.is_revoked, e.revoke_reason, e.revoked_by, e.revoked_at, e.rubric_baseline_id, e.rubric_snapshot_json,
  e.sop_snapshot, e.materials_snapshot_json, e.score_cap, e.submitted_expert_count, e.total_score,
  e.final_score, e.is_capped, e.overall_score_json, e.summary_comment, e.completed_by, e.completed_at,
  e.created_by, e.created_at, e.updated_at, e.confirm_basis, e.confirm_material_refs_json, e.confirm_note,
  e.confirmed_by, e.confirmed_at
FROM review_execution e
WHERE EXISTS (SELECT 1 FROM review_item ri WHERE ri.id = e.activity_id);

DROP TABLE review_execution;
ALTER TABLE review_execution_new RENAME TO review_execution;

CREATE INDEX IF NOT EXISTS idx_exec_review_item_order
  ON review_execution (review_item_id, sequence_no, depth, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_active_root
  ON review_execution (review_item_id)
  WHERE parent_execution_id IS NULL AND is_revoked = 0;
CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_active_child
  ON review_execution (review_item_id, parent_execution_id)
  WHERE parent_execution_id IS NOT NULL AND is_revoked = 0;
CREATE UNIQUE INDEX IF NOT EXISTS uq_exec_in_flight
  ON review_execution (review_item_id)
  WHERE lifecycle_status IN ('PREPARING', 'SCORING');

-- 重建 review_session_item：activity_id -> review_item_id
CREATE TABLE review_session_item_new (
  id                    TEXT PRIMARY KEY,
  session_id            TEXT NOT NULL REFERENCES review_session(id) ON DELETE CASCADE,
  review_item_id        TEXT NOT NULL REFERENCES review_item(id) ON DELETE CASCADE,
  planned_at            TEXT,
  execution_id          TEXT UNIQUE REFERENCES review_execution(id) ON DELETE SET NULL,
  started_at            TEXT,
  cancelled_at          TEXT,
  cancelled_by          TEXT REFERENCES sys_user(id),
  cancel_reason         TEXT,
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (cancelled_at IS NULL OR (cancel_reason IS NOT NULL AND execution_id IS NULL))
);

INSERT INTO review_session_item_new (
  id, session_id, review_item_id, planned_at, execution_id, started_at,
  cancelled_at, cancelled_by, cancel_reason, created_by, created_at
)
SELECT
  i.id, i.session_id, i.activity_id, i.planned_at, i.execution_id, i.started_at,
  i.cancelled_at, i.cancelled_by, i.cancel_reason, i.created_by, i.created_at
FROM review_session_item i
WHERE EXISTS (SELECT 1 FROM review_item ri WHERE ri.id = i.activity_id);

DROP TABLE review_session_item;
ALTER TABLE review_session_item_new RENAME TO review_session_item;
CREATE INDEX IF NOT EXISTS idx_review_session_item_session ON review_session_item (session_id);
CREATE INDEX IF NOT EXISTS idx_review_session_item_review_item ON review_session_item (review_item_id);

DROP TABLE review_activity_spec;
DROP TABLE activity;
