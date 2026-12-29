-- foliover:foreign-keys-off
-- 2026-12-29：建议性评审（规则见 DOC-02 §4.3，结构见 DOC-06 §3.23）。
-- 建议性评审不限次数、不设分数上限：每次照评分模型给出是否通过，没有通过就可以再评，
-- 不决定项目的环节与结局。评审模型的最多次数改为可空（建议性评审为空）。
-- 评审模型去掉「能否撤回」：撤回是项目方撤回立项，记在立项任务上；业务管理员作废出错的一次
-- 评审不受评审模型限制。
-- 旧数据：预设的建议性评审模型改为不限次数；已开评的建议性评审，记下的评审规则同样改为不限次数、
-- 不设上限；建议性评审中因次数用尽成为「未通过不可再评」的，改回「未通过可再评」。
-- 预设评审模型的说明仍是原文的，一并更新。

CREATE TABLE review_model_new (
  id                    TEXT PRIMARY KEY,
  code                  TEXT NOT NULL UNIQUE,
  name                  TEXT NOT NULL,
  nature                TEXT NOT NULL CHECK (nature IN ('DECISIVE', 'ADVISORY')),
  review_mode           TEXT NOT NULL CHECK (review_mode IN ('EXPERT_GROUP', 'FORMAL_MEETING')),
  max_rounds            INTEGER CHECK (max_rounds IS NULL OR max_rounds >= 1),
  score_caps_json       TEXT NOT NULL DEFAULT '[]',
  confirm_basis         TEXT NOT NULL CHECK (confirm_basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT')),
  description           TEXT,
  is_active             INTEGER NOT NULL DEFAULT 1,
  sort_order            INTEGER NOT NULL DEFAULT 1,
  updated_by            TEXT REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
  -- 决定性评审有最多次数；建议性评审不限次数
  CHECK ((nature = 'DECISIVE' AND max_rounds IS NOT NULL) OR (nature = 'ADVISORY' AND max_rounds IS NULL))
);

INSERT INTO review_model_new (id, code, name, nature, review_mode, max_rounds, score_caps_json,
  confirm_basis, description, is_active, sort_order, updated_by, created_at, updated_at)
SELECT id, code, name, nature, review_mode,
  CASE WHEN nature = 'ADVISORY' THEN NULL ELSE max_rounds END,
  CASE WHEN nature = 'ADVISORY' THEN '[]' ELSE score_caps_json END,
  confirm_basis, description, is_active, sort_order, updated_by, created_at, updated_at
FROM review_model;

DROP TABLE review_model;
ALTER TABLE review_model_new RENAME TO review_model;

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
UPDATE review SET review_rule_json = json_remove(review_rule_json, '$.allowRevoke')
WHERE review_rule_json IS NOT NULL;
UPDATE review SET review_rule_json = json_set(review_rule_json, '$.maxRounds', NULL, '$.scoreCaps', json('[]'))
WHERE review_rule_json IS NOT NULL AND json_extract(review_rule_json, '$.nature') = 'ADVISORY';

-- 建议性评审不会因次数用尽而不可再评
UPDATE review_execution
SET outcome = 'FAILED_RETRYABLE',
    overall_score_json = CASE
      WHEN json_valid(overall_score_json) AND json_extract(overall_score_json, '$.outcome') = 'FAILED_FINAL'
        THEN json_set(overall_score_json, '$.outcome', 'FAILED_RETRYABLE')
      ELSE overall_score_json END
WHERE outcome = 'FAILED_FINAL'
  AND activity_id IN (
    SELECT a.id FROM activity a JOIN review r ON r.id = a.review_id
    WHERE json_extract(r.review_rule_json, '$.nature') = 'ADVISORY');
UPDATE activity SET status = 'FAILED_RETRYABLE'
WHERE status = 'FAILED_FINAL'
  AND review_id IN (
    SELECT id FROM review WHERE json_extract(review_rule_json, '$.nature') = 'ADVISORY');
