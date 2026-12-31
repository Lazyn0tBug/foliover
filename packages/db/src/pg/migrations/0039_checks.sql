-- 2026-12-31：检查类任务（月报检查、初验测试、成果检查、收入稽核，规则见 DOC-02 §4.4、§8.4）。
-- 新增三张表：evaluation_item（评价项）、check_round（检查轮次）、check_record（检查记录）。
-- 扩展 confirmation 约束：支持检查轮次（CHECK_ROUND）与任务项（TASK_ITEM）确认登记，
-- 并允许 CHECK_ROUND 的 project_id 为空。

CREATE TABLE IF NOT EXISTS evaluation_item (
  id                    UUID PRIMARY KEY,
  task_template_code    VARCHAR(32) REFERENCES task_template(code) ON DELETE CASCADE,
  task_id               UUID REFERENCES task(id) ON DELETE CASCADE,
  code                  VARCHAR(64) NOT NULL,
  name                  VARCHAR(128) NOT NULL,
  options_json          JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order            INTEGER NOT NULL DEFAULT 1,
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((task_template_code IS NOT NULL) <> (task_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_eval_item_template_code
  ON evaluation_item (task_template_code, code)
  WHERE task_template_code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_eval_item_task_code
  ON evaluation_item (task_id, code)
  WHERE task_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_eval_item_template ON evaluation_item (task_template_code, sort_order);
CREATE INDEX IF NOT EXISTS idx_eval_item_task ON evaluation_item (task_id, sort_order);

CREATE TABLE IF NOT EXISTS check_round (
  id                    UUID PRIMARY KEY,
  task_id               UUID NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  seq                   INTEGER NOT NULL CHECK (seq >= 1),
  month                 VARCHAR(7),
  bulletin_note         TEXT,
  bulletin_file_json    JSONB,
  opened_by             UUID NOT NULL REFERENCES sys_user(id),
  opened_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (task_id, seq)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_check_round_task_month
  ON check_round (task_id, month)
  WHERE month IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_check_round_task ON check_round (task_id, seq);

CREATE TABLE IF NOT EXISTS check_record (
  id                    UUID PRIMARY KEY,
  round_id              UUID NOT NULL REFERENCES check_round(id) ON DELETE CASCADE,
  task_id               UUID NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  project_id            UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  results_json          JSONB NOT NULL DEFAULT '{}'::jsonb,
  outcome_entries_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  note                  TEXT,
  status                VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'EVALUATED')),
  evaluated_by          UUID REFERENCES sys_user(id),
  evaluated_at          TIMESTAMPTZ,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (round_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_check_record_task_project ON check_record (task_id, project_id);
CREATE INDEX IF NOT EXISTS idx_check_record_project ON check_record (project_id);

-- 扩展 confirmation 约束
ALTER TABLE confirmation ALTER COLUMN project_id DROP NOT NULL;

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'confirmation'::regclass AND contype = 'c'
  LOOP
    EXECUTE format('ALTER TABLE confirmation DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE confirmation
  ADD CONSTRAINT ck_confirmation_kind CHECK (
    kind IN (
      'REVIEW_RESULT',
      'RESEARCH_TERMINATION',
      'INITIATION_CONFIRMATION',
      'INITIATION_TERMINATION',
      'MONTHLY_CHECK_CONFIRMATION',
      'INITIAL_TEST_CONFIRMATION',
      'OUTCOME_CHECK_CONFIRMATION',
      'INCOME_AUDIT_CONFIRMATION'
    )
  ),
  ADD CONSTRAINT ck_confirmation_target_type CHECK (
    target_type IN ('REVIEW_ROUND', 'PROJECT', 'CHECK_ROUND', 'TASK_ITEM')
  ),
  ADD CONSTRAINT ck_confirmation_basis CHECK (
    basis IS NULL OR basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED')
  ),
  ADD CONSTRAINT ck_confirmation_project_required CHECK (
    target_type = 'CHECK_ROUND' OR project_id IS NOT NULL
  ),
  ADD CONSTRAINT ck_confirmation_combo CHECK (
    (kind = 'REVIEW_RESULT' AND target_type = 'REVIEW_ROUND' AND result IN ('PASSED', 'FAILED'))
    OR (kind = 'RESEARCH_TERMINATION' AND target_type = 'PROJECT' AND result IN ('TERMINATED', 'REVOKED'))
    OR (kind = 'INITIATION_CONFIRMATION' AND target_type = 'PROJECT' AND result IN ('INITIATED', 'NOT_INITIATED'))
    OR (kind = 'INITIATION_TERMINATION' AND target_type = 'PROJECT' AND result IN ('RETURNED', 'WITHDRAWN'))
    OR (kind = 'MONTHLY_CHECK_CONFIRMATION' AND target_type = 'CHECK_ROUND' AND result IN ('CONFIRMED'))
    OR (kind = 'INITIAL_TEST_CONFIRMATION' AND target_type IN ('TASK_ITEM', 'PROJECT') AND result IN ('PASSED'))
    OR (kind = 'OUTCOME_CHECK_CONFIRMATION' AND target_type IN ('TASK_ITEM', 'PROJECT') AND result IN ('CONFIRMED'))
    OR (kind = 'INCOME_AUDIT_CONFIRMATION' AND target_type IN ('TASK_ITEM', 'PROJECT') AND result IN ('MET', 'NOT_MET'))
  );

-- 预设模板评价项
INSERT INTO evaluation_item (id, task_template_code, task_id, code, name, options_json, sort_order, is_active) VALUES
  ('99999999-9999-4999-8999-999999990001', 'MONTHLY_CHECK', NULL, 'DOC', '文档', '["合格","存在问题","未提交"]'::jsonb, 1, TRUE),
  ('99999999-9999-4999-8999-999999990002', 'MONTHLY_CHECK', NULL, 'CODE', '代码', '["合格","存在问题","未提交"]'::jsonb, 2, TRUE),
  ('99999999-9999-4999-8999-999999990003', 'MONTHLY_CHECK', NULL, 'HOURS', '工时', '["合格","存在问题","未提交"]'::jsonb, 3, TRUE),
  ('99999999-9999-4999-8999-999999990004', 'MONTHLY_CHECK', NULL, 'WORKLOAD', '工作量指标', '["合格","存在问题","未提交"]'::jsonb, 4, TRUE),
  ('99999999-9999-4999-8999-999999990011', 'INITIAL_TEST', NULL, 'STATIC_TEST', '静态测试', '["通过","未通过"]'::jsonb, 1, TRUE),
  ('99999999-9999-4999-8999-999999990012', 'INITIAL_TEST', NULL, 'DYNAMIC_TEST', '动态测试', '["通过","未通过"]'::jsonb, 2, TRUE)
ON CONFLICT DO NOTHING;

-- 复制预设评价项到已有项目集的对应检查任务
INSERT INTO evaluation_item (id, task_template_code, task_id, code, name, options_json, sort_order, is_active)
SELECT gen_random_uuid(), NULL, t.id, e.code, e.name, e.options_json, e.sort_order, e.is_active
FROM task t
JOIN evaluation_item e ON e.task_template_code = t.template_code
WHERE t.task_kind = 'CHECK'
  AND NOT EXISTS (
    SELECT 1 FROM evaluation_item x WHERE x.task_id = t.id AND x.code = e.code
  );

-- 存量已通过决定性初验评审并确认的项目，补登初验测试确认（MIGRATED）
INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis, note,
                          registered_by, registered_at)
SELECT gen_random_uuid(),
       'INITIAL_TEST_CONFIRMATION', 'PROJECT', a.project_id, a.project_id, 'PASSED', 'MIGRATED',
       '迁移补登：初验测试确认上线前已通过初验评审',
       COALESCE(MIN(c.registered_by::text)::uuid, MIN(a.created_by::text)::uuid),
       COALESCE(MIN(c.registered_at), NOW())
FROM activity a
JOIN review r ON r.id = a.review_id
LEFT JOIN review_model m ON m.id = r.review_model_id
JOIN review_execution e ON e.activity_id = a.id AND e.is_revoked = FALSE AND e.outcome = 'PASSED'
JOIN confirmation c ON c.kind = 'REVIEW_RESULT' AND c.target_type = 'REVIEW_ROUND' AND c.target_id = e.id
  AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
WHERE a.activity_type = 'REVIEW' AND a.stage_code = 'INITIAL_ACCEPTANCE'
  AND COALESCE(r.review_rule_json->>'nature', m.nature, 'DECISIVE') = 'DECISIVE'
  AND NOT EXISTS (
    SELECT 1 FROM confirmation ic
    WHERE ic.project_id = a.project_id AND ic.kind = 'INITIAL_TEST_CONFIRMATION'
  )
GROUP BY a.project_id;
