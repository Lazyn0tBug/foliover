-- 2026-12-31：线下打分表（规则见 DOC-02 §4.3、§9.4，结构见 DOC-06）。
-- review_submission 增加提交方式（ONLINE 在线打分 / UPLOAD 线下上传）与上传的原打分表文件信息。
-- 既有打分记录一律视为在线打分（ONLINE）。

ALTER TABLE review_submission
  ADD COLUMN IF NOT EXISTS submission_mode VARCHAR(16) NOT NULL DEFAULT 'ONLINE'
  CHECK (submission_mode IN ('ONLINE', 'UPLOAD'));

ALTER TABLE review_submission
  ADD COLUMN IF NOT EXISTS sheet_file_json JSONB;
