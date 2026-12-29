-- 2026-12-29：任务模板（规则见 DOC-02 §4.2、§8.1，结构见 DOC-06 §3.14）。
-- 评审种类并入任务模板：review_kind 改名为 task_template，原种类成为评审类的任务模板，编码不变，
-- 评审照旧以 kind_code 引用它。任务模板按上下级组成研发管理的任务层次：研发管理之下是五个环节
-- 与月报检查，环节之下是具体的任务（业务模型第 4.1 节）。研发管理与五个环节随迁移写入、结构固定；
-- 其余预设任务也随迁移写入，之后由业务管理员维护。评审的环节由所在的环节任务推出，不再单独保存。
ALTER TABLE review_kind RENAME TO task_template;
ALTER TABLE task_template RENAME COLUMN kind_code TO code;
ALTER TABLE task_template
  ADD COLUMN task_kind VARCHAR(24) NOT NULL DEFAULT 'REVIEW',
  ADD COLUMN parent_code VARCHAR(32) REFERENCES task_template(code),
  ADD COLUMN check_kind VARCHAR(24),
  ADD COLUMN confirm_options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN exit_codes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN default_review_model_id UUID REFERENCES review_model(id),
  ADD COLUMN default_rubric_id UUID REFERENCES rubric(id),
  ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE task_template ALTER COLUMN task_kind DROP DEFAULT;
ALTER TABLE task_template ALTER COLUMN stage_code DROP NOT NULL;

-- 研发管理、五个环节与环节下的预设任务（评审之外的）
INSERT INTO task_template (code, name, task_kind, parent_code, sort_order, check_kind, confirm_options_json, exit_codes_json) VALUES
  ('RD_MANAGEMENT', '研发管理', 'MANAGEMENT', NULL, 1, NULL, '[]', '[]'),
  ('INITIATION', '立项', 'STAGE', 'RD_MANAGEMENT', 1, NULL, '[]', '["INIT_CONFIRM"]'),
  ('DAILY', '日常管理', 'STAGE', 'RD_MANAGEMENT', 2, NULL, '[]', '["DESIGN_REVIEW"]'),
  ('INITIAL_ACCEPTANCE', '初验', 'STAGE', 'RD_MANAGEMENT', 3, NULL, '[]', '["INITIAL_TEST","PRE_ACCEPT_REVIEW"]'),
  ('FINAL_ACCEPTANCE', '终验', 'STAGE', 'RD_MANAGEMENT', 4, NULL, '[]', '["FINAL_ACCEPT_REVIEW"]'),
  ('DELIVERY', '交付', 'STAGE', 'RD_MANAGEMENT', 5, NULL, '[]', '["OUTCOME_COLLECTION","CAPABILITY_INTAKE"]'),
  ('MONTHLY_CHECK', '月报检查', 'CHECK', 'RD_MANAGEMENT', 6, 'MONTHLY', '[]', '[]'),
  ('INIT_PREP', '立项准备', 'GENERAL', 'INITIATION', 1, NULL, '[]', '[]'),
  ('INIT_CONFIRM', '立项确认', 'CONFIRM', 'INITIATION', 5, NULL, '["已立项","未立项"]', '[]'),
  ('INITIAL_TEST', '初验测试', 'CHECK', 'INITIAL_ACCEPTANCE', 1, 'ACCEPTANCE_TEST', '[]', '[]'),
  ('OUTCOME_CHECK', '成果检查', 'CHECK', 'FINAL_ACCEPTANCE', 1, 'OUTCOME', '[]', '[]'),
  ('INCOME_AUDIT', '收入稽核', 'CONFIRM', 'FINAL_ACCEPTANCE', 2, NULL, '["达到约定","未达到约定"]', '[]'),
  ('OUTCOME_COLLECTION', '成果归集', 'GENERAL', 'DELIVERY', 1, NULL, '[]', '[]'),
  ('CAPABILITY_INTAKE', '能力入库', 'CAPABILITY_INTAKE', 'DELIVERY', 1, NULL, '[]', '[]');

-- 原评审种类成为评审类的任务模板，挂在原环节之下；自建的种类排在预设之后
UPDATE task_template SET
  parent_code = stage_code,
  sort_order = CASE code
    WHEN 'INIT_REVIEW' THEN 4
    WHEN 'DESIGN_REVIEW' THEN 1
    WHEN 'PRE_ACCEPT_REVIEW' THEN 1
    WHEN 'FINAL_ACCEPT_REVIEW' THEN 3
    ELSE 100 + sort_order
  END
WHERE task_kind = 'REVIEW';

-- 业务模型中的六个评审，缺的补上；预设的默认评审模型
INSERT INTO task_template (code, name, task_kind, parent_code, sort_order, allow_late_join, is_active) VALUES
  ('INIT_TECH_REVIEW', '立项技术评审', 'REVIEW', 'INITIATION', 2, FALSE, TRUE),
  ('INIT_BIZ_REVIEW', '立项业务评审', 'REVIEW', 'INITIATION', 3, FALSE, TRUE),
  ('INIT_REVIEW', '立项评审', 'REVIEW', 'INITIATION', 4, TRUE, TRUE),
  ('DESIGN_REVIEW', '系统设计评审', 'REVIEW', 'DAILY', 1, FALSE, TRUE),
  ('PRE_ACCEPT_REVIEW', '初验评审', 'REVIEW', 'INITIAL_ACCEPTANCE', 1, FALSE, TRUE),
  ('FINAL_ACCEPT_REVIEW', '终验评审', 'REVIEW', 'FINAL_ACCEPTANCE', 3, FALSE, TRUE)
ON CONFLICT (code) DO NOTHING;
UPDATE task_template SET default_review_model_id = CASE code
    WHEN 'INIT_TECH_REVIEW' THEN 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03'::uuid
    WHEN 'INIT_BIZ_REVIEW' THEN 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03'::uuid
    WHEN 'DESIGN_REVIEW' THEN 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02'::uuid
    ELSE 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01'::uuid
  END
WHERE code IN ('INIT_TECH_REVIEW', 'INIT_BIZ_REVIEW', 'INIT_REVIEW', 'DESIGN_REVIEW', 'PRE_ACCEPT_REVIEW', 'FINAL_ACCEPT_REVIEW');

ALTER TABLE task_template DROP COLUMN stage_code, DROP COLUMN revision;
ALTER TABLE task_template
  ADD CONSTRAINT ck_task_template_kind CHECK (task_kind IN ('MANAGEMENT', 'STAGE', 'GENERAL', 'REVIEW', 'CHECK', 'CONFIRM', 'CAPABILITY_INTAKE')),
  ADD CONSTRAINT ck_task_template_check_kind CHECK (check_kind IS NULL OR check_kind IN ('MONTHLY', 'ACCEPTANCE_TEST', 'OUTCOME')),
  ADD CONSTRAINT ck_task_template_check_has_kind CHECK ((task_kind = 'CHECK') = (check_kind IS NOT NULL)),
  ADD CONSTRAINT ck_task_template_parent CHECK (task_kind = 'MANAGEMENT' OR parent_code IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_task_template_parent ON task_template (parent_code);
