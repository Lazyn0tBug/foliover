-- foliover:foreign-keys-off
-- 2026-12-29：评审每一次的结果只记通过或未通过（规则见 DOC-02 §4.3，结构见 DOC-06 §3.24）。
-- 能不能再评由评审规则按次数推出，不再记在每一次上；评审项照旧记本轮未通过或次数用尽。
-- 次数用尽在各环节相同，不再推出研发中止；研发中止由业务管理员在项目上登记。
-- 旧数据：执行记录的结果与总体评分里的结果，未通过可再评、未通过不可再评都改为未通过。

CREATE TABLE review_execution_new (
  id                    TEXT PRIMARY KEY,
  activity_id           TEXT NOT NULL REFERENCES activity(id) ON DELETE RESTRICT,
  parent_execution_id   TEXT REFERENCES review_execution(id),
  depth                 INTEGER NOT NULL CHECK (depth >= 1),
  sequence_no           INTEGER NOT NULL CHECK (sequence_no >= 1),
  lifecycle_status      TEXT NOT NULL DEFAULT 'PREPARING' CHECK (lifecycle_status IN ('PREPARING', 'SCORING', 'COMPLETED')),
  outcome               TEXT CHECK (outcome IS NULL OR outcome IN ('PASSED', 'FAILED')),
  is_revoked            INTEGER NOT NULL DEFAULT 0 CHECK (is_revoked IN (0, 1)),
  revoke_reason         TEXT,
  revoked_by            TEXT REFERENCES sys_user(id),
  revoked_at            TEXT,
  rubric_baseline_id             TEXT REFERENCES "rubric_baseline"(id),
  rubric_snapshot_json  TEXT NOT NULL,
  sop_snapshot          TEXT NOT NULL DEFAULT '',
  materials_snapshot_json TEXT NOT NULL DEFAULT '[]',
  score_cap             REAL,
  submitted_expert_count INTEGER,
  total_score           REAL,                          -- 总分（含加分，封顶前）
  final_score           REAL,
  is_capped             INTEGER,
  overall_score_json    TEXT,                          -- 总体评分，出分时一次写入
  summary_comment       TEXT,
  completed_by          TEXT REFERENCES sys_user(id),
  completed_at          TEXT,
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (is_revoked = 0 OR (lifecycle_status = 'COMPLETED' AND revoke_reason IS NOT NULL)),
  CHECK (lifecycle_status <> 'COMPLETED' OR outcome IS NOT NULL)
);

INSERT INTO review_execution_new (
  id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked,
  revoke_reason, revoked_by, revoked_at, rubric_baseline_id, rubric_snapshot_json, sop_snapshot,
  materials_snapshot_json, score_cap, submitted_expert_count, total_score, final_score, is_capped,
  overall_score_json, summary_comment, completed_by, completed_at, created_by, created_at,
  updated_at
)
SELECT
  id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status,
  CASE WHEN outcome IN ('FAILED_RETRYABLE', 'FAILED_FINAL') THEN 'FAILED' ELSE outcome END,
  is_revoked, revoke_reason, revoked_by, revoked_at, rubric_baseline_id, rubric_snapshot_json,
  sop_snapshot, materials_snapshot_json, score_cap, submitted_expert_count, total_score,
  final_score, is_capped,
  CASE WHEN json_valid(overall_score_json)
         AND json_extract(overall_score_json, '$.outcome') IN ('FAILED_RETRYABLE', 'FAILED_FINAL')
       THEN json_set(overall_score_json, '$.outcome', 'FAILED') ELSE overall_score_json END,
  summary_comment, completed_by, completed_at, created_by, created_at, updated_at
FROM review_execution;

DROP TABLE review_execution;
ALTER TABLE review_execution_new RENAME TO review_execution;

CREATE INDEX idx_exec_activity
  ON review_execution (activity_id, sequence_no, depth, created_at);
CREATE UNIQUE INDEX uq_exec_active_child
  ON review_execution (activity_id, parent_execution_id)
  WHERE parent_execution_id IS NOT NULL AND is_revoked = 0;
CREATE UNIQUE INDEX uq_exec_active_root
  ON review_execution (activity_id)
  WHERE parent_execution_id IS NULL AND is_revoked = 0;
CREATE UNIQUE INDEX uq_exec_in_flight
  ON review_execution (activity_id)
  WHERE lifecycle_status IN ('PREPARING', 'SCORING');
