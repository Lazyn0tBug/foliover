-- 2026-12-29：材料名录与材料集（规则见 DOC-02 §4.5、§8.1，结构见 DOC-06 §3.16）。
-- 材料天然归属项目，按材料与标签归类；名录给出每种材料的标签、默认提交方、适用建议与适用条件。
-- 材料集是一组要求提交的材料，作为模板预设、可以修改与新增；任务模板选一个默认材料集，
-- 创建项目集时按它复制出任务的材料清单。默认材料集只写给仍然存在的模板。

CREATE TABLE IF NOT EXISTS material_kind (
  code                      VARCHAR(40) PRIMARY KEY,
  name                      VARCHAR(40) NOT NULL UNIQUE,
  tags_json                 JSONB NOT NULL DEFAULT '[]'::jsonb,
  default_submitter         VARCHAR(20) NOT NULL DEFAULT 'PROJECT_MEMBER' CHECK (default_submitter IN ('PROJECT_MEMBER', 'BIZ_ADMIN')),
  suggested_stages_json     JSONB NOT NULL DEFAULT '[]'::jsonb,
  suggested_task_kinds_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  condition                 VARCHAR(24) CHECK (condition IS NULL OR condition IN ('FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE')),
  note                      TEXT,
  sort_order                INTEGER NOT NULL DEFAULT 1,
  is_active                 BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by                UUID REFERENCES sys_user(id),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS material_set (
  code        VARCHAR(40) PRIMARY KEY,
  name        VARCHAR(40) NOT NULL UNIQUE,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 1,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by  UUID REFERENCES sys_user(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS material_set_entry (
  set_code           VARCHAR(40) NOT NULL REFERENCES material_set(code),
  seq                INTEGER NOT NULL,
  material_kind_code VARCHAR(40) NOT NULL REFERENCES material_kind(code),
  required           BOOLEAN NOT NULL DEFAULT TRUE,
  note               TEXT,
  PRIMARY KEY (set_code, seq)
);
CREATE INDEX IF NOT EXISTS idx_material_set_entry_kind ON material_set_entry (material_kind_code);

ALTER TABLE task_template ADD COLUMN default_material_set_code VARCHAR(40) REFERENCES material_set(code);

-- 预设的材料名录
INSERT INTO material_kind (code, name, tags_json, default_submitter, suggested_stages_json, suggested_task_kinds_json, condition, note, sort_order) VALUES
  ('APPLICATION', '立项申报书', '["立项"]'::jsonb, 'PROJECT_MEMBER', '["INITIATION"]'::jsonb, '[]'::jsonb, NULL, NULL, 1),
  ('REQUIREMENTS', '需求规格说明书', '["系统设计"]'::jsonb, 'PROJECT_MEMBER', '["DAILY"]'::jsonb, '[]'::jsonb, NULL, NULL, 2),
  ('SYSTEM_DESIGN', '系统设计文档', '["系统设计"]'::jsonb, 'PROJECT_MEMBER', '["DAILY"]'::jsonb, '[]'::jsonb, NULL, NULL, 3),
  ('USER_MANUAL', '用户手册', '["交付"]'::jsonb, 'PROJECT_MEMBER', '["INITIAL_ACCEPTANCE", "FINAL_ACCEPTANCE", "DELIVERY"]'::jsonb, '[]'::jsonb, NULL, NULL, 4),
  ('OPS_MANUAL', '部署与运维手册', '["交付"]'::jsonb, 'PROJECT_MEMBER', '["FINAL_ACCEPTANCE", "DELIVERY"]'::jsonb, '[]'::jsonb, NULL, NULL, 5),
  ('INITIAL_REPORT', '初验报告', '["验收"]'::jsonb, 'PROJECT_MEMBER', '["INITIAL_ACCEPTANCE"]'::jsonb, '[]'::jsonb, NULL, NULL, 6),
  ('SUMMARY_REPORT', '研发总结报告', '["验收"]'::jsonb, 'PROJECT_MEMBER', '["FINAL_ACCEPTANCE", "DELIVERY"]'::jsonb, '[]'::jsonb, NULL, NULL, 7),
  ('TEST_BUILD', '被测版本', '["测试"]'::jsonb, 'PROJECT_MEMBER', '["INITIAL_ACCEPTANCE"]'::jsonb, '["CHECK"]'::jsonb, NULL, '安装包或访问地址', 8),
  ('TEST_REPORT', '测试报告', '["测试"]'::jsonb, 'BIZ_ADMIN', '["INITIAL_ACCEPTANCE"]'::jsonb, '[]'::jsonb, NULL, NULL, 9),
  ('SIGNED_SHEET', '签字材料', '["签字"]'::jsonb, 'BIZ_ADMIN', '[]'::jsonb, '["REVIEW"]'::jsonb, 'SIGNED_MATERIAL', '评审结论的签字页', 10),
  ('INIT_APPROVAL', '立项批复', '["立项"]'::jsonb, 'BIZ_ADMIN', '["INITIATION"]'::jsonb, '["CONFIRM"]'::jsonb, NULL, NULL, 11),
  ('MONTHLY_REPORT', '月报', '["月报"]'::jsonb, 'PROJECT_MEMBER', '[]'::jsonb, '["CHECK"]'::jsonb, NULL, '每月一份', 12),
  ('OUTCOME_PROOF', '成果证明', '["成果"]'::jsonb, 'PROJECT_MEMBER', '["FINAL_ACCEPTANCE"]'::jsonb, '[]'::jsonb, NULL, '对照约定的能力与成果逐项提供', 13),
  ('AUDIT_RESULT', '稽核结果', '["稽核"]'::jsonb, 'BIZ_ADMIN', '["FINAL_ACCEPTANCE"]'::jsonb, '["CONFIRM"]'::jsonb, NULL, NULL, 14),
  ('SOURCE_PACKAGE', '源代码与安装包', '["交付"]'::jsonb, 'PROJECT_MEMBER', '["DELIVERY"]'::jsonb, '[]'::jsonb, NULL, NULL, 15),
  ('CAPABILITY_LIST', '能力与成果清单', '["能力"]'::jsonb, 'PROJECT_MEMBER', '["DELIVERY"]'::jsonb, '["CAPABILITY_INTAKE"]'::jsonb, NULL, NULL, 16);

-- 预设的材料集
INSERT INTO material_set (code, name, sort_order) VALUES
  ('INITIATION_SET', '立项材料集', 1),
  ('INIT_CONFIRM_SET', '立项确认材料集', 2),
  ('DESIGN_REVIEW_SET', '系统设计评审材料集', 3),
  ('MONTHLY_SET', '月报材料集', 4),
  ('INITIAL_TEST_SET', '初验测试材料集', 5),
  ('PRE_ACCEPT_SET', '初验评审材料集', 6),
  ('OUTCOME_CHECK_SET', '成果检查材料集', 7),
  ('INCOME_AUDIT_SET', '收入稽核材料集', 8),
  ('FINAL_ACCEPT_SET', '终验评审材料集', 9),
  ('DELIVERY_SET', '成果归集材料集', 10),
  ('CAPABILITY_SET', '能力入库材料集', 11);
INSERT INTO material_set_entry (set_code, seq, material_kind_code) VALUES
  ('INITIATION_SET', 1, 'APPLICATION'),
  ('INITIATION_SET', 2, 'SIGNED_SHEET'),
  ('INIT_CONFIRM_SET', 1, 'INIT_APPROVAL'),
  ('DESIGN_REVIEW_SET', 1, 'REQUIREMENTS'),
  ('DESIGN_REVIEW_SET', 2, 'SYSTEM_DESIGN'),
  ('DESIGN_REVIEW_SET', 3, 'SIGNED_SHEET'),
  ('MONTHLY_SET', 1, 'MONTHLY_REPORT'),
  ('INITIAL_TEST_SET', 1, 'TEST_BUILD'),
  ('INITIAL_TEST_SET', 2, 'TEST_REPORT'),
  ('PRE_ACCEPT_SET', 1, 'SYSTEM_DESIGN'),
  ('PRE_ACCEPT_SET', 2, 'USER_MANUAL'),
  ('PRE_ACCEPT_SET', 3, 'INITIAL_REPORT'),
  ('PRE_ACCEPT_SET', 4, 'TEST_REPORT'),
  ('PRE_ACCEPT_SET', 5, 'SIGNED_SHEET'),
  ('OUTCOME_CHECK_SET', 1, 'OUTCOME_PROOF'),
  ('INCOME_AUDIT_SET', 1, 'AUDIT_RESULT'),
  ('FINAL_ACCEPT_SET', 1, 'SUMMARY_REPORT'),
  ('FINAL_ACCEPT_SET', 2, 'USER_MANUAL'),
  ('FINAL_ACCEPT_SET', 3, 'OPS_MANUAL'),
  ('FINAL_ACCEPT_SET', 4, 'SIGNED_SHEET'),
  ('DELIVERY_SET', 1, 'REQUIREMENTS'),
  ('DELIVERY_SET', 2, 'SYSTEM_DESIGN'),
  ('DELIVERY_SET', 3, 'USER_MANUAL'),
  ('DELIVERY_SET', 4, 'OPS_MANUAL'),
  ('DELIVERY_SET', 5, 'SUMMARY_REPORT'),
  ('DELIVERY_SET', 6, 'SOURCE_PACKAGE'),
  ('CAPABILITY_SET', 1, 'CAPABILITY_LIST');

-- 各任务的默认材料集
UPDATE task_template SET default_material_set_code = 'INITIATION_SET' WHERE code = 'INIT_PREP';
UPDATE task_template SET default_material_set_code = 'INITIATION_SET' WHERE code = 'INIT_TECH_REVIEW';
UPDATE task_template SET default_material_set_code = 'INITIATION_SET' WHERE code = 'INIT_BIZ_REVIEW';
UPDATE task_template SET default_material_set_code = 'INITIATION_SET' WHERE code = 'INIT_REVIEW';
UPDATE task_template SET default_material_set_code = 'INIT_CONFIRM_SET' WHERE code = 'INIT_CONFIRM';
UPDATE task_template SET default_material_set_code = 'DESIGN_REVIEW_SET' WHERE code = 'DESIGN_REVIEW';
UPDATE task_template SET default_material_set_code = 'MONTHLY_SET' WHERE code = 'MONTHLY_CHECK';
UPDATE task_template SET default_material_set_code = 'INITIAL_TEST_SET' WHERE code = 'INITIAL_TEST';
UPDATE task_template SET default_material_set_code = 'PRE_ACCEPT_SET' WHERE code = 'PRE_ACCEPT_REVIEW';
UPDATE task_template SET default_material_set_code = 'OUTCOME_CHECK_SET' WHERE code = 'OUTCOME_CHECK';
UPDATE task_template SET default_material_set_code = 'INCOME_AUDIT_SET' WHERE code = 'INCOME_AUDIT';
UPDATE task_template SET default_material_set_code = 'FINAL_ACCEPT_SET' WHERE code = 'FINAL_ACCEPT_REVIEW';
UPDATE task_template SET default_material_set_code = 'DELIVERY_SET' WHERE code = 'OUTCOME_COLLECTION';
UPDATE task_template SET default_material_set_code = 'CAPABILITY_SET' WHERE code = 'CAPABILITY_INTAKE';
