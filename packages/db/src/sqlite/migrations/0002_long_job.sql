-- 2026-12-18：长任务表。会跑很久的操作（评分模型助手、Excel 导入评分模型）在后台执行，
-- 请求只负责发起与查询；进度与结果写在这里，连接断了也不丢，前端按编号轮询接回。
-- heartbeat_at 由执行方定时刷新；进程退出后不再刷新，查询时据此把任务判为失败。
CREATE TABLE IF NOT EXISTS long_job (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('RUBRIC_COPILOT', 'RUBRIC_EXCEL_IMPORT')),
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
-- 同一对象同一种任务同时只能有一个在执行
CREATE UNIQUE INDEX IF NOT EXISTS uq_long_job_running
  ON long_job (kind, target_type, target_id) WHERE status = 'RUNNING';
CREATE INDEX IF NOT EXISTS idx_long_job_creator ON long_job (created_by, created_at DESC);
