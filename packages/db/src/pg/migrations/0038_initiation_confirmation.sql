-- 2026-12-31：立项确认与立项退回/撤回（规则见 DOC-02 §6.1、§8.2，结构见 DOC-06）。
-- confirmation 表扩展两类登记：INITIATION_CONFIRMATION（INITIATED / NOT_INITIATED）与
-- INITIATION_TERMINATION（RETURNED / WITHDRAWN）；存量已通过决定性立项评审确认的项目自动补登。

DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'confirmation'::regclass AND contype = 'c'
  LOOP
    EXECUTE format('ALTER TABLE confirmation DROP CONSTRAINT %I', con_name);
  END LOOP;
END $$;

ALTER TABLE confirmation
  ADD CONSTRAINT confirmation_kind_check
  CHECK (kind IN ('REVIEW_RESULT', 'RESEARCH_TERMINATION', 'INITIATION_CONFIRMATION', 'INITIATION_TERMINATION'));

ALTER TABLE confirmation
  ADD CONSTRAINT confirmation_target_type_check
  CHECK (target_type IN ('REVIEW_ROUND', 'PROJECT'));

ALTER TABLE confirmation
  ADD CONSTRAINT confirmation_basis_check
  CHECK (basis IS NULL OR basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED'));

ALTER TABLE confirmation
  ADD CONSTRAINT confirmation_kind_result_check
  CHECK (
    (kind = 'REVIEW_RESULT' AND target_type = 'REVIEW_ROUND' AND result IN ('PASSED', 'FAILED'))
    OR (kind = 'RESEARCH_TERMINATION' AND target_type = 'PROJECT' AND result IN ('TERMINATED', 'REVOKED'))
    OR (kind = 'INITIATION_CONFIRMATION' AND target_type = 'PROJECT' AND result IN ('INITIATED', 'NOT_INITIATED'))
    OR (kind = 'INITIATION_TERMINATION' AND target_type = 'PROJECT' AND result IN ('RETURNED', 'WITHDRAWN'))
  );

-- 存量已通过决定性立项评审并确认的项目，补登立项确认（已立项）
INSERT INTO confirmation (kind, target_type, target_id, project_id, result, basis, note,
                          registered_by, registered_at)
SELECT 'INITIATION_CONFIRMATION', 'PROJECT', a.project_id, a.project_id, 'INITIATED', 'MIGRATED',
       '迁移补登：立项确认上线前已通过立项评审',
       (array_agg(c.registered_by ORDER BY c.registered_at ASC))[1],
       MIN(c.registered_at)
FROM activity a
JOIN review r ON r.id = a.review_id
LEFT JOIN review_model m ON m.id = r.review_model_id
JOIN review_execution e ON e.activity_id = a.id AND NOT e.is_revoked AND e.outcome = 'PASSED'
JOIN confirmation c ON c.kind = 'REVIEW_RESULT' AND c.target_type = 'REVIEW_ROUND' AND c.target_id = e.id
  AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
WHERE a.activity_type = 'REVIEW' AND a.stage_code = 'INITIATION'
  AND COALESCE(r.review_rule_json ->> 'nature', m.nature, 'DECISIVE') = 'DECISIVE'
  AND NOT EXISTS (
    SELECT 1 FROM confirmation ic
    WHERE ic.project_id = a.project_id
      AND ic.kind IN ('INITIATION_CONFIRMATION', 'INITIATION_TERMINATION')
  )
GROUP BY a.project_id;
