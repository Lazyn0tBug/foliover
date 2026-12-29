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

ALTER TABLE review ADD COLUMN IF NOT EXISTS review_model_id UUID REFERENCES review_model(id);
ALTER TABLE review ADD COLUMN IF NOT EXISTS review_rule_json JSONB;

UPDATE review r SET review_model_id = COALESCE(
  (SELECT t.review_model_id FROM task t WHERE t.id = r.task_id),
  (SELECT tt.default_review_model_id FROM task_template tt WHERE tt.code = r.kind_code));

UPDATE task t SET review_model_id = r.review_model_id
FROM review r
WHERE r.task_id = t.id AND t.task_kind = 'REVIEW' AND t.review_model_id IS NULL
  AND r.review_model_id IS NOT NULL;

WITH src AS (
  SELECT r.id AS review_id,
    COALESCE(m.id::text, '') AS model_id, COALESCE(m.name, '') AS model_name,
    COALESCE(m.nature, 'DECISIVE') AS nature, COALESCE(m.review_mode, 'FORMAL_MEETING') AS review_mode,
    COALESCE(m.allow_revoke, TRUE) AS allow_revoke, COALESCE(m.confirm_basis, 'SCORE_RESULT') AS confirm_basis,
    COALESCE(m.max_rounds, 1) AS model_rounds, COALESCE(m.score_caps_json, '[]'::jsonb) AS model_caps,
    b.schema_json -> 'defaultRetryPolicy' AS policy
  FROM review r
  LEFT JOIN review_model m ON m.id = r.review_model_id
  LEFT JOIN rubric_baseline b ON b.review_id = r.id AND b.kind = 'REVIEW'
  WHERE r.status <> 'PLANNING'
),
counted AS (
  SELECT s.*,
    CASE
      WHEN s.policy IS NULL OR jsonb_typeof(s.policy) <> 'object' THEN s.model_rounds
      WHEN (s.policy ->> 'allowRetry') = 'false' THEN 1
      WHEN s.policy -> 'maxAttempts' IS NULL OR jsonb_typeof(s.policy -> 'maxAttempts') = 'null' THEN COALESCE(
        (SELECT (c.config_value #>> '{}')::int FROM sys_config c WHERE c.config_key = 'review.maxRoundsLimit'), 10)
      ELSE (s.policy ->> 'maxAttempts')::int
    END AS rounds,
    CASE
      WHEN s.policy IS NULL OR jsonb_typeof(s.policy) <> 'object' THEN NULL
      WHEN jsonb_typeof(s.policy -> 'attemptScoreCaps') = 'array'
        THEN jsonb_array_length(s.policy -> 'attemptScoreCaps')
      ELSE 0
    END AS cap_count
  FROM src s
)
UPDATE review r SET review_rule_json = jsonb_build_object(
  'reviewModelId', c.model_id,
  'reviewModelName', c.model_name,
  'nature', c.nature,
  'reviewMode', c.review_mode,
  'maxRounds', c.rounds,
  'scoreCaps', CASE
    WHEN c.cap_count IS NULL THEN c.model_caps
    WHEN c.cap_count = 0 THEN '[]'::jsonb
    ELSE (SELECT jsonb_agg(c.policy -> 'attemptScoreCaps' -> LEAST(g.i, c.cap_count - 1) ORDER BY g.i)
          FROM generate_series(0, c.rounds - 1) AS g(i))
  END,
  'allowRevoke', c.allow_revoke,
  'confirmBasis', c.confirm_basis)
FROM counted c
WHERE r.id = c.review_id;

UPDATE rubric_baseline SET schema_json = schema_json - 'defaultRetryPolicy'
WHERE schema_json ? 'defaultRetryPolicy';

ALTER TABLE review_activity_spec DROP COLUMN IF EXISTS allow_retry;
ALTER TABLE review_activity_spec DROP COLUMN IF EXISTS max_attempts;
ALTER TABLE review_activity_spec DROP COLUMN IF EXISTS retry_score_caps_json;
ALTER TABLE review_model DROP COLUMN IF EXISTS required_experts;
