-- 2026-12-29：评审会与日程（规则见 DOC-02 §4.3、§6.2，结构见 DOC-06 §3.26）。
-- 评审会是评审的一场会议或一次组织，只登记线下已经安排好的：时间、线下或线上、地点、说明。
-- 一个评审可以有多场，再评另记一场。每场记参加的项目，每个项目一条日程（计划时间可以与整场不同）；
-- 排进日程的项目才能开评，开评时这一次评审记到日程上，成绩仍记在评审上。
-- 取消某个项目的日程即更新日程：记下取消人、时间与原因，日程保留，用于计划与实际对照。
-- 评审会不删除，序号在一个评审内依次编号。
-- 开评时间记在日程上（实际开评），出分时间取那一次评审的出分时间。
-- 旧数据：开评过的评审补一场「第 1 场」（还没开评的评审不补，由业务管理员按线下安排登记），已开评过的评审项补一条日程，对应最后一次评审，计划与实际开评时间取那一次的建立时间。

CREATE TABLE review_session (
  id                    TEXT PRIMARY KEY,
  review_id             TEXT NOT NULL REFERENCES review(id) ON DELETE CASCADE,
  seq                   INTEGER NOT NULL CHECK (seq >= 1),
  title                 TEXT NOT NULL,
  scheduled_at          TEXT,
  mode                  TEXT CHECK (mode IS NULL OR mode IN ('OFFLINE', 'ONLINE')),
  location              TEXT,
  note                  TEXT,
  notice_sent_at        TEXT,
  notice_stale          INTEGER NOT NULL DEFAULT 0 CHECK (notice_stale IN (0, 1)),
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (review_id, seq)
);

CREATE TABLE review_session_item (
  id                    TEXT PRIMARY KEY,
  session_id            TEXT NOT NULL REFERENCES review_session(id) ON DELETE CASCADE,
  activity_id           TEXT NOT NULL REFERENCES activity(id) ON DELETE CASCADE,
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
CREATE INDEX idx_review_session_item_session ON review_session_item (session_id);
CREATE INDEX idx_review_session_item_activity ON review_session_item (activity_id);

-- 开评过的评审补一场「第 1 场」，时间取最早开评的时间
INSERT INTO review_session (id, review_id, seq, title, scheduled_at, created_by, created_at, updated_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       r.id, 1, '第 1 场',
       (SELECT MIN(e.created_at) FROM review_execution e JOIN activity a ON a.id = e.activity_id
        WHERE a.review_id = r.id AND e.lifecycle_status <> 'PREPARING'
          AND NOT (e.is_revoked = 1 AND e.total_score IS NULL AND COALESCE(e.submitted_expert_count, 0) = 0
                   AND json_extract(e.overall_score_json, '$.abortedBeforeCompletion') = 1)),
       r.created_by, r.created_at, r.updated_at
FROM review r
WHERE EXISTS (
  SELECT 1 FROM review_execution e JOIN activity a ON a.id = e.activity_id
  WHERE a.review_id = r.id AND e.lifecycle_status <> 'PREPARING'
    AND NOT (e.is_revoked = 1 AND e.total_score IS NULL AND COALESCE(e.submitted_expert_count, 0) = 0
             AND json_extract(e.overall_score_json, '$.abortedBeforeCompletion') = 1));

-- 已开评过的评审项补一条日程，对应最后一次开评过的评审
INSERT INTO review_session_item (id, session_id, activity_id, planned_at, execution_id, started_at, created_by, created_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       s.id, a.id, last.created_at, last.id, last.created_at, last.created_by, last.created_at
FROM activity a
JOIN review_session s ON s.review_id = a.review_id AND s.seq = 1
JOIN review_execution last ON last.id = (
  SELECT e.id FROM review_execution e
  WHERE e.activity_id = a.id AND e.lifecycle_status <> 'PREPARING'
    AND NOT (e.is_revoked = 1 AND e.total_score IS NULL AND COALESCE(e.submitted_expert_count, 0) = 0
             AND json_extract(e.overall_score_json, '$.abortedBeforeCompletion') = 1)
  ORDER BY e.sequence_no DESC LIMIT 1)
WHERE a.activity_type = 'REVIEW';
