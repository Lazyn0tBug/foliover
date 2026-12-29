-- 2026-12-29：评审规则（规则见 DOC-02 §4.3，结构见 DOC-06 §3.22）。
-- 评审选用评审模型（与评审任务的评审模型同步），第一次开评时记下当时的评审规则（review_rule_json）；
-- 次数与各次分数上限不再存在评分模型（schema_json.defaultRetryPolicy）与评审项（review_activity_spec）里。
-- 专家人数是日常安排，评审模型不再记。
-- 评审的评审模型取评审任务的，没有的取评审种类（任务模板）的默认评审模型。
-- 已开评的评审照原来的次数与分数上限记下评审规则，结果不变：
--   性质、组织方式、能否撤回、确认依据取所选评审模型（没有评审模型的按决定性、正式评审会、能撤回、评分结果）；
--   次数与各次分数上限取评审基线里原来的再评规则：不能再评为一次，不限次数的记为系统参数
--   review.maxRoundsLimit（缺省 10）；给出的上限少于次数时，后面各次沿用最后一个上限（原来的做法）。
-- 还没有开评的评审不记，按所选评审模型的当前内容进行。

ALTER TABLE review ADD COLUMN review_model_id TEXT REFERENCES review_model(id);
ALTER TABLE review ADD COLUMN review_rule_json TEXT;

UPDATE review SET review_model_id = COALESCE(
  (SELECT t.review_model_id FROM task t WHERE t.id = review.task_id),
  (SELECT tt.default_review_model_id FROM task_template tt WHERE tt.code = review.kind_code));

UPDATE task SET review_model_id = (SELECT r.review_model_id FROM review r WHERE r.task_id = task.id)
WHERE task_kind = 'REVIEW' AND review_model_id IS NULL
  AND EXISTS (SELECT 1 FROM review r WHERE r.task_id = task.id AND r.review_model_id IS NOT NULL);

CREATE TEMP TABLE rr_n AS
WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 98)
SELECT i FROM n;

CREATE TEMP TABLE rr AS
SELECT r.id AS review_id,
  COALESCE(m.id, '') AS model_id, COALESCE(m.name, '') AS model_name,
  COALESCE(m.nature, 'DECISIVE') AS nature, COALESCE(m.review_mode, 'FORMAL_MEETING') AS review_mode,
  COALESCE(m.allow_revoke, 1) AS allow_revoke, COALESCE(m.confirm_basis, 'SCORE_RESULT') AS confirm_basis,
  COALESCE(m.max_rounds, 1) AS model_rounds, COALESCE(m.score_caps_json, '[]') AS model_caps,
  json_extract(b.schema_json, '$.defaultRetryPolicy') AS policy,
  CAST(NULL AS INTEGER) AS rounds
FROM review r
LEFT JOIN review_model m ON m.id = r.review_model_id
LEFT JOIN rubric_baseline b ON b.review_id = r.id AND b.kind = 'REVIEW'
WHERE r.status <> 'PLANNING';

UPDATE rr SET rounds = CASE
  WHEN policy IS NULL THEN model_rounds
  WHEN json_extract(policy, '$.allowRetry') = 0 THEN 1
  WHEN json_extract(policy, '$.maxAttempts') IS NULL THEN COALESCE(
    (SELECT CAST(c.config_value AS INTEGER) FROM sys_config c WHERE c.config_key = 'review.maxRoundsLimit'), 10)
  ELSE json_extract(policy, '$.maxAttempts')
END;

UPDATE review SET review_rule_json = (
  SELECT json_object(
    'reviewModelId', rr.model_id,
    'reviewModelName', rr.model_name,
    'nature', rr.nature,
    'reviewMode', rr.review_mode,
    'maxRounds', rr.rounds,
    'scoreCaps', CASE
      WHEN rr.policy IS NULL THEN json(rr.model_caps)
      WHEN COALESCE(json_array_length(rr.policy, '$.attemptScoreCaps'), 0) = 0 THEN json('[]')
      ELSE (SELECT json_group_array(v) FROM (
        SELECT json_extract(rr.policy, '$.attemptScoreCaps[' ||
          MIN(n.i, json_array_length(rr.policy, '$.attemptScoreCaps') - 1) || ']') AS v
        FROM rr_n n WHERE n.i < rr.rounds ORDER BY n.i))
    END,
    'allowRevoke', CASE WHEN rr.allow_revoke = 1 THEN json('true') ELSE json('false') END,
    'confirmBasis', rr.confirm_basis)
  FROM rr WHERE rr.review_id = review.id)
WHERE id IN (SELECT review_id FROM rr);

DROP TABLE rr;
DROP TABLE rr_n;

UPDATE rubric_baseline SET schema_json = json_remove(schema_json, '$.defaultRetryPolicy')
WHERE json_type(schema_json, '$.defaultRetryPolicy') IS NOT NULL;

ALTER TABLE review_activity_spec DROP COLUMN allow_retry;
ALTER TABLE review_activity_spec DROP COLUMN max_attempts;
ALTER TABLE review_activity_spec DROP COLUMN retry_score_caps_json;
ALTER TABLE review_model DROP COLUMN required_experts;
