-- 2026-12-18：模型调用的最近结果（与 SQLite 迁移 0004 同构）。
-- 智能体每次调用模型都更新所用模型这一行，系统管理员在「模型」页看到最近的失败与连续失败次数。
ALTER TABLE ai_model_config ADD COLUMN IF NOT EXISTS last_call_ok_at TIMESTAMPTZ;
ALTER TABLE ai_model_config ADD COLUMN IF NOT EXISTS last_call_failed_at TIMESTAMPTZ;
ALTER TABLE ai_model_config ADD COLUMN IF NOT EXISTS last_call_error TEXT;
ALTER TABLE ai_model_config ADD COLUMN IF NOT EXISTS consecutive_call_failures INTEGER NOT NULL DEFAULT 0;
