-- 2026-12-18：模型调用的最近结果。智能体每次调用模型（成功或失败）都更新所用模型这一行，
-- 系统管理员在「模型」页能看到哪个模型最近在失败、失败原因与连续失败次数，
-- 不必等用户反馈或翻日志。只记最近一次，不留历史（历史在 ai_run_trace 与日志里）。
ALTER TABLE ai_model_config ADD COLUMN last_call_ok_at TEXT;
ALTER TABLE ai_model_config ADD COLUMN last_call_failed_at TEXT;
-- 最近一次失败的说明（已归类，如「超时（60 秒无响应）」「鉴权失败（HTTP 401）」），最多 300 字
ALTER TABLE ai_model_config ADD COLUMN last_call_error TEXT;
-- 连续失败次数，成功一次即清零
ALTER TABLE ai_model_config ADD COLUMN consecutive_call_failures INTEGER NOT NULL DEFAULT 0;
