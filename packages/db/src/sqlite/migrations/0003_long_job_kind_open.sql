-- 2026-12-18：去掉 long_job.kind 的 CHECK。任务种类随功能增加（看板分析、手动备份……），
-- 由程序在写入前校验；SQLite 改 CHECK 只能重建表，若每加一种都重建一次，代价不值得。
-- status 的 CHECK 保留：状态机是固定的，不会随功能扩张。
-- 本表没有被其他表引用，按「新建 → 复制 → 删除 → 改名」重建即可；索引随旧表删除，改名后重建。
CREATE TABLE long_job_new (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('RUNNING', 'SUCCEEDED', 'FAILED')),
  target_type       TEXT NOT NULL,
  target_id         TEXT NOT NULL,
  progress_json     TEXT,
  result_json       TEXT,
  error_message     TEXT,
  trace_id          TEXT NOT NULL,
  created_by        TEXT NOT NULL REFERENCES sys_user(id),
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  heartbeat_at      TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at       TEXT
);
INSERT INTO long_job_new (
  id, kind, status, target_type, target_id, progress_json, result_json, error_message,
  trace_id, created_by, created_at, heartbeat_at, finished_at
)
SELECT
  id, kind, status, target_type, target_id, progress_json, result_json, error_message,
  trace_id, created_by, created_at, heartbeat_at, finished_at
FROM long_job;
DROP TABLE long_job;
ALTER TABLE long_job_new RENAME TO long_job;
-- 同一对象同一种任务同时只能有一个在执行
CREATE UNIQUE INDEX IF NOT EXISTS uq_long_job_running
  ON long_job (kind, target_type, target_id) WHERE status = 'RUNNING';
CREATE INDEX IF NOT EXISTS idx_long_job_creator ON long_job (created_by, created_at DESC);
-- 页面重新打开时按「对象 + 种类 + 发起人」找最近一次任务
CREATE INDEX IF NOT EXISTS idx_long_job_target ON long_job (kind, target_type, target_id, created_at DESC);
-- 清理已结束的旧任务时按结束时间筛选
CREATE INDEX IF NOT EXISTS idx_long_job_finished ON long_job (finished_at) WHERE finished_at IS NOT NULL;
