-- v7.4（P5.4）：评审派生自往次评审、再评规则归入评分模型、评分模型修改用业务锁、未开评评审可废弃。
-- 1. review 增加派生来源 derived_from_review_id（被派生的评审废弃时置空）
--    与修改锁 rubric_lock_user_id / rubric_lock_expires_at（到期即视为无锁）。
-- 2. 所有评审（含已开评与已关闭的）的评审项，再评规则一律改为所用版本
--    （评审项自己的版本，没有则取评审的版本）里的 defaultRetryPolicy；
--    与原设定不同的写一条审计。已有执行节点与结论不重算，新规则只影响之后能否再评。
-- 3. 删除 rubric.revision（并发修改改由锁解决）、review.rubric_confirmed_revision、
--    review.retry_policy_json、review_kind 的默认评分模型与默认再评规则。
-- 4. 新增 review_code_seq：评审编号按年份原子递增，编号不复用；
--    以现有评审编号的最大序号为起点。

ALTER TABLE review
    ADD COLUMN IF NOT EXISTS derived_from_review_id UUID REFERENCES review(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS rubric_lock_user_id UUID REFERENCES sys_user(id),
    ADD COLUMN IF NOT EXISTS rubric_lock_expires_at TIMESTAMPTZ;

WITH target AS (
    SELECT s.activity_id,
           COALESCE(s.rubric_id, rv.rubric_id) AS rubric_id,
           jsonb_build_object(
               'allowRetry', s.allow_retry,
               'maxAttempts', s.max_attempts,
               'attemptScoreCaps', COALESCE(s.retry_score_caps_json, '[]'::jsonb)
           ) AS before_policy,
           jsonb_build_object(
               'allowRetry', COALESCE((r.schema_json -> 'defaultRetryPolicy' ->> 'allowRetry')::boolean, FALSE),
               'maxAttempts', (r.schema_json -> 'defaultRetryPolicy' ->> 'maxAttempts')::int,
               'attemptScoreCaps', COALESCE(r.schema_json -> 'defaultRetryPolicy' -> 'attemptScoreCaps', '[]'::jsonb)
           ) AS after_policy
      FROM review_activity_spec s
      JOIN activity a ON a.id = s.activity_id
      JOIN review rv ON rv.id = a.review_id
      JOIN rubric r ON r.id = COALESCE(s.rubric_id, rv.rubric_id)
     WHERE r.schema_json ? 'defaultRetryPolicy'
),
changed AS (
    SELECT * FROM target WHERE before_policy IS DISTINCT FROM after_policy
),
updated AS (
    UPDATE review_activity_spec s
       SET allow_retry = (c.after_policy ->> 'allowRetry')::boolean,
           max_attempts = (c.after_policy ->> 'maxAttempts')::int,
           retry_score_caps_json = c.after_policy -> 'attemptScoreCaps',
           updated_at = NOW()
      FROM changed c
     WHERE s.activity_id = c.activity_id
    RETURNING s.activity_id
)
INSERT INTO business_audit_log
    (trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot)
SELECT 'migration-0011', NULL, 'SYSTEM', 'ACTIVITY_RETRY_POLICY_MIGRATED', 'ACTIVITY', c.activity_id::text,
       'v7.4：再评规则改为所用评分模型版本里的再评规则',
       jsonb_build_object('rubricId', c.rubric_id, 'before', c.before_policy, 'after', c.after_policy)
  FROM changed c
  JOIN updated u ON u.activity_id = c.activity_id;

ALTER TABLE rubric DROP COLUMN IF EXISTS revision;
ALTER TABLE review DROP COLUMN IF EXISTS rubric_confirmed_revision;
ALTER TABLE review DROP COLUMN IF EXISTS retry_policy_json;
ALTER TABLE review_kind DROP COLUMN IF EXISTS default_rubric_code;
ALTER TABLE review_kind DROP COLUMN IF EXISTS default_retry_policy_json;

CREATE TABLE IF NOT EXISTS review_code_seq (
    year                    INTEGER PRIMARY KEY,
    last_seq                INTEGER NOT NULL CHECK (last_seq >= 0)
);

INSERT INTO review_code_seq (year, last_seq)
SELECT substring(review_code FROM 4 FOR 4)::int,
       MAX(substring(review_code FROM 9)::int)
  FROM review
 WHERE review_code ~ '^RV-[0-9]{4}-[0-9]+$'
 GROUP BY substring(review_code FROM 4 FOR 4)::int
ON CONFLICT (year) DO NOTHING;
