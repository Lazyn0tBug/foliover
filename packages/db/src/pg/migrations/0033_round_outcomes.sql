-- 2026-12-29：评审每一次的结果只记通过或未通过（规则见 DOC-02 §4.3，结构见 DOC-06 §3.24）。
-- 能不能再评由评审规则按次数推出，不再记在每一次上；评审项照旧记本轮未通过或次数用尽。
-- 次数用尽在各环节相同，不再推出研发中止；研发中止由业务管理员在项目上登记。
-- 旧数据：执行记录的结果与总体评分里的结果，未通过可再评、未通过不可再评都改为未通过。

ALTER TABLE review_execution DROP CONSTRAINT IF EXISTS review_execution_outcome_check;

UPDATE review_execution
SET outcome = 'FAILED',
    overall_score_json = CASE
      WHEN overall_score_json ->> 'outcome' IN ('FAILED_RETRYABLE', 'FAILED_FINAL')
        THEN jsonb_set(overall_score_json, '{outcome}', '"FAILED"')
      ELSE overall_score_json END
WHERE outcome IN ('FAILED_RETRYABLE', 'FAILED_FINAL');

ALTER TABLE review_execution ADD CONSTRAINT review_execution_outcome_check
  CHECK (outcome IS NULL OR outcome IN ('PASSED', 'FAILED'));
