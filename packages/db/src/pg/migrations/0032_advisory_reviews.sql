-- 2026-12-29：建议性评审（规则见 DOC-02 §4.3，结构见 DOC-06 §3.23）。
-- 建议性评审不限次数、不设分数上限：每次照评分模型给出是否通过，没有通过就可以再评，
-- 不决定项目的环节与结局。评审模型的最多次数改为可空（建议性评审为空）。
-- 评审模型去掉「能否撤回」：撤回是项目方撤回立项，记在立项任务上；业务管理员作废出错的一次
-- 评审不受评审模型限制。
-- 旧数据：预设的建议性评审模型改为不限次数；已开评的建议性评审，记下的评审规则同样改为不限次数、
-- 不设上限；建议性评审中因次数用尽成为「未通过不可再评」的，改回「未通过可再评」。
-- 预设评审模型的说明仍是原文的，一并更新。

ALTER TABLE review_model DROP CONSTRAINT IF EXISTS review_model_check;
ALTER TABLE review_model ALTER COLUMN max_rounds DROP NOT NULL;
UPDATE review_model SET max_rounds = NULL, score_caps_json = '[]'::jsonb WHERE nature = 'ADVISORY';
ALTER TABLE review_model ADD CONSTRAINT review_model_rounds_check
  CHECK ((nature = 'DECISIVE' AND max_rounds IS NOT NULL) OR (nature = 'ADVISORY' AND max_rounds IS NULL));
ALTER TABLE review_model DROP COLUMN IF EXISTS allow_revoke;

UPDATE review_model SET description = '默认用于立项评审、初验评审、终验评审：最多两次，第二次最高 80 分，凭签字材料确认。'
WHERE code = 'ACCEPTANCE_REVIEW'
  AND description = '默认用于立项评审、初验评审、终验评审：最多两次，第二次最高 80 分，不能撤回，凭签字材料确认。';
UPDATE review_model SET description = '默认用于系统设计评审：最多三次，第二、三次最高 85 分，按评分结果确认。'
WHERE code = 'DOCUMENT_REVIEW'
  AND description = '默认用于系统设计评审：最多三次，第二、三次最高 85 分，能撤回，按评分结果确认。';
UPDATE review_model SET description = '默认用于立项技术评审、立项业务评审：不限次数，不设分数上限；每次给出是否通过，没有通过可以再评，不决定项目的环节与结局。'
WHERE code = 'ADVISORY_REVIEW'
  AND description = '默认用于立项技术评审、立项业务评审：一次，只记建议与意见，不判定通过与否。';

-- 记下的评审规则：去掉能否撤回；建议性评审不限次数、不设上限
UPDATE review SET review_rule_json = review_rule_json - 'allowRevoke'
WHERE review_rule_json IS NOT NULL;
UPDATE review SET review_rule_json = review_rule_json || '{"maxRounds": null, "scoreCaps": []}'::jsonb
WHERE review_rule_json ->> 'nature' = 'ADVISORY';

-- 建议性评审不会因次数用尽而不可再评
UPDATE review_execution
SET outcome = 'FAILED_RETRYABLE',
    overall_score_json = CASE
      WHEN overall_score_json ->> 'outcome' = 'FAILED_FINAL'
        THEN jsonb_set(overall_score_json, '{outcome}', '"FAILED_RETRYABLE"')
      ELSE overall_score_json END
WHERE outcome = 'FAILED_FINAL'
  AND activity_id IN (
    SELECT a.id FROM activity a JOIN review r ON r.id = a.review_id
    WHERE r.review_rule_json ->> 'nature' = 'ADVISORY');
UPDATE activity SET status = 'FAILED_RETRYABLE'
WHERE status = 'FAILED_FINAL'
  AND review_id IN (SELECT id FROM review WHERE review_rule_json ->> 'nature' = 'ADVISORY');
