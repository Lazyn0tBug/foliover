-- 2026-12-18：去掉 long_job.kind 的 CHECK。任务种类随功能增加（看板分析、手动备份……），
-- 由程序在写入前校验，加一种任务不必再改表。status 的 CHECK 保留：状态机是固定的。
ALTER TABLE long_job DROP CONSTRAINT IF EXISTS long_job_kind_check;
-- 页面重新打开时按「对象 + 种类 + 发起人」找最近一次任务
CREATE INDEX IF NOT EXISTS idx_long_job_target ON long_job (kind, target_type, target_id, created_at DESC);
-- 清理已结束的旧任务时按结束时间筛选
CREATE INDEX IF NOT EXISTS idx_long_job_finished ON long_job (finished_at) WHERE finished_at IS NOT NULL;
