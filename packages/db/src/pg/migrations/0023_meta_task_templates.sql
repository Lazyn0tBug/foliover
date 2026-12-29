-- 2026-12-29：元任务模板（规则见 DOC-02 §4.2、§8.1，结构见 DOC-06 §3.15）。
-- 元任务模板是约定，以编码为标识；预设业务模型附录 B 的 41 个元任务。任务模板加上预设的元任务：
-- 评审与检查分准备、实施、确认三段，其他任务不分段；预设照业务模型第 4 节各任务的流程写入。
-- 原有的自定义评审种类不带预设，由业务管理员按需挑选。

CREATE TABLE IF NOT EXISTS meta_task_template (
  code                  VARCHAR(40) PRIMARY KEY,
  name                  VARCHAR(60) NOT NULL,
  actor                 VARCHAR(20) NOT NULL CHECK (actor IN ('BIZ_ADMIN', 'PROJECT_MEMBER', 'EXPERT', 'SYSTEM')),
  provides_json         JSONB NOT NULL DEFAULT '[]'::jsonb,
  cites_json            JSONB NOT NULL DEFAULT '[]'::jsonb,
  completion            TEXT,
  notifies              TEXT,
  sort_order            INTEGER NOT NULL DEFAULT 1,
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by            UUID REFERENCES sys_user(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE task_template ADD COLUMN preset_meta_tasks_json JSONB NOT NULL DEFAULT '[]'::jsonb;

INSERT INTO meta_task_template (code, name, actor, provides_json, cites_json, completion, notifies, sort_order) VALUES
  ('INIT_NOTICE', '立项通知', 'BIZ_ADMIN', '["立项通知"]', '[]', '提供立项通知并发布', '项目人员', 1),
  ('INIT_REQUIREMENTS', '立项要求', 'BIZ_ADMIN', '["立项要求"]', '[]', '提供立项要求并发布', '项目人员', 2),
  ('SET_PARTICIPANTS', '确定参评项目', 'BIZ_ADMIN', '[]', '[]', '列出参加本次评审的项目', NULL, 3),
  ('SCHEDULE_NOTICE', '通知与时间安排', 'BIZ_ADMIN', '[]', '[]', '定下评审会的时间与地点或线上方式，发出通知', '项目人员、专家', 4),
  ('ROOM_PREP', '会议室准备', 'BIZ_ADMIN', '[]', '[]', '会议室落实', NULL, 5),
  ('PUBLISH_MATERIAL_REQ', '发布材料要求', 'BIZ_ADMIN', '["评审材料要求"]', '[]', '发布评审材料要求', '项目人员', 6),
  ('SUBMIT_REVIEW_MATERIALS', '提交评审材料', 'PROJECT_MEMBER', '["评审材料"]', '["评审材料要求"]', '按材料清单提交评审材料', '业务管理员', 7),
  ('SELECT_EXPERTS', '选择专家', 'BIZ_ADMIN', '[]', '[]', '专家人选确定', '专家', 8),
  ('SELECT_REVIEW_MODEL', '选择评审模型', 'BIZ_ADMIN', '[]', '[]', '选定评审模型', NULL, 9),
  ('CONFIRM_RUBRIC', '确认评分模型', 'BIZ_ADMIN', '["评分表（新编评分模型时）"]', '[]', '评分模型确认', NULL, 10),
  ('ENTER_OBJECTIVE_DATA', '录入客观数据', 'BIZ_ADMIN', '[]', '["测试报告", "成果证明", "稽核结果"]', '客观项全部录入', NULL, 11),
  ('EXPERT_SCORING', '评审打分', 'EXPERT', '["打分表（线下打分时）"]', '["评审材料"]', '提交打分与意见', '业务管理员', 12),
  ('SCORE_SUMMARY', '出分与意见汇总', 'SYSTEM', '[]', '["打分与意见"]', '全部专家提交后按评分模型出分并汇总意见', '业务管理员', 13),
  ('REVIEW_SIGNOFF', '评审签字', 'BIZ_ADMIN', '["签字材料"]', '[]', '提供签字材料', NULL, 14),
  ('RECORD_REVIEW_RESULT', '登记评审结果', 'BIZ_ADMIN', '[]', '["签字材料或评分结果"]', '登记每个项目的评审结果', '项目人员', 15),
  ('INIT_APPROVAL_CONTRACT', '立项批复与合同', 'BIZ_ADMIN', '["立项批复", "立项合同"]', '[]', '提供立项批复与立项合同', NULL, 16),
  ('RECORD_INIT_RESULT', '登记立项结果', 'BIZ_ADMIN', '[]', '["立项批复", "立项合同"]', '登记每个项目已立项或未立项', '项目人员', 17),
  ('MONTHLY_SCOPE', '确定当月范围', 'BIZ_ADMIN', '[]', '[]', '列出本月要提交月报的项目', NULL, 18),
  ('MONTHLY_NOTICE', '通知提交月报', 'BIZ_ADMIN', '["月报要求"]', '[]', '发布月报要求', '项目人员', 19),
  ('SUBMIT_MONTHLY_REPORT', '提交月报', 'PROJECT_MEMBER', '["月报"]', '["月报要求"]', '提交当月月报', '业务管理员', 20),
  ('MONTHLY_EVALUATE', '逐项评价', 'BIZ_ADMIN', '[]', '["月报"]', '按评价项逐项记下结果', NULL, 21),
  ('MONTHLY_BULLETIN', '形成通报', 'BIZ_ADMIN', '["月报通报"]', '[]', '提供当月通报', '项目人员', 22),
  ('MONTHLY_CONFIRM', '登记确认', 'BIZ_ADMIN', '[]', '["月报通报"]', '登记当月检查完成', NULL, 23),
  ('PUBLISH_TEST_REQ', '发布测试要求', 'BIZ_ADMIN', '["测试要求"]', '[]', '发布测试要求', '项目人员', 24),
  ('SUBMIT_TEST_BUILD', '提交被测版本与文档', 'PROJECT_MEMBER', '["被测版本", "测试环境说明与文档"]', '["测试要求"]', '提交被测版本与文档', '业务管理员', 25),
  ('STATIC_TEST', '静态测试（线下）', 'BIZ_ADMIN', '[]', '["被测版本与文档"]', '线下静态测试完成', NULL, 26),
  ('DYNAMIC_TEST', '动态测试（线下）', 'BIZ_ADMIN', '[]', '["被测版本与文档"]', '线下动态测试完成', NULL, 27),
  ('UPLOAD_TEST_REPORT', '上传测试报告', 'BIZ_ADMIN', '["测试报告"]', '[]', '提供测试报告', '项目人员', 28),
  ('CONFIRM_INITIAL_TEST', '初验测试确认', 'BIZ_ADMIN', '[]', '["测试报告"]', '测试全部通过后确认', '项目人员', 29),
  ('LIST_AGREED_OUTCOMES', '列出约定成果', 'BIZ_ADMIN', '[]', '["立项合同"]', '列出每项约定成果与约定数', '项目人员', 30),
  ('SUBMIT_OUTCOME_PROOF', '提交成果证明', 'PROJECT_MEMBER', '["成果证明"]', '[]', '提交成果证明', '业务管理员', 31),
  ('VERIFY_OUTCOMES', '逐项核对', 'BIZ_ADMIN', '[]', '["成果证明"]', '记下每项约定成果的完成数', NULL, 32),
  ('CONFIRM_OUTCOME_CHECK', '成果检查确认', 'BIZ_ADMIN', '[]', '[]', '确认成果检查结果', '项目人员', 33),
  ('UPLOAD_AUDIT_RESULT', '上传稽核结果', 'BIZ_ADMIN', '["稽核结果"]', '[]', '提供稽核结果', NULL, 34),
  ('RECORD_AUDIT_CONCLUSION', '登记稽核结论', 'BIZ_ADMIN', '[]', '["稽核结果"]', '登记达到约定或未达到约定', '项目人员', 35),
  ('PUBLISH_COLLECTION_LIST', '发布归集清单', 'BIZ_ADMIN', '["成果归集的资料清单"]', '[]', '发布成果归集的资料清单', '项目人员', 36),
  ('SUBMIT_DELIVERY_MATERIALS', '提交交付材料', 'PROJECT_MEMBER', '["交付材料"]', '["成果归集的资料清单", "各月月报"]', '按清单提交交付材料', '业务管理员', 37),
  ('CONFIRM_COLLECTION', '成果归集确认', 'BIZ_ADMIN', '[]', '["交付材料"]', '材料齐备后确认', '项目人员', 38),
  ('UPLOAD_CAPABILITY_LIST', '上传能力与成果清单', 'PROJECT_MEMBER', '["能力与成果清单"]', '[]', '提供拟入库的能力与成果清单', '业务管理员', 39),
  ('MATCH_CAPABILITY_CATALOG', '对照能力目录', 'BIZ_ADMIN', '[]', '["能力与成果清单"]', '为每一项确定新增、新版本或关联已有能力', NULL, 40),
  ('RECORD_INTAKE', '登记入库', 'BIZ_ADMIN', '[]', '["能力与成果清单"]', '登记入库结果', '项目人员', 41);

UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "INIT_NOTICE", "phase": null, "sortOrder": 1}, {"metaTaskCode": "INIT_REQUIREMENTS", "phase": null, "sortOrder": 2}]'::jsonb WHERE code = 'INIT_PREP';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 1}]'::jsonb WHERE code = 'INIT_TECH_REVIEW';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 1}]'::jsonb WHERE code = 'INIT_BIZ_REVIEW';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "REVIEW_SIGNOFF", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb WHERE code = 'INIT_REVIEW';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "INIT_APPROVAL_CONTRACT", "phase": null, "sortOrder": 1}, {"metaTaskCode": "RECORD_INIT_RESULT", "phase": null, "sortOrder": 2}]'::jsonb WHERE code = 'INIT_CONFIRM';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 1}]'::jsonb WHERE code = 'DESIGN_REVIEW';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "PUBLISH_TEST_REQ", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SUBMIT_TEST_BUILD", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "STATIC_TEST", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "DYNAMIC_TEST", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "UPLOAD_TEST_REPORT", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "CONFIRM_INITIAL_TEST", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb WHERE code = 'INITIAL_TEST';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "ENTER_OBJECTIVE_DATA", "phase": "PREPARE", "sortOrder": 9}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "REVIEW_SIGNOFF", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb WHERE code = 'PRE_ACCEPT_REVIEW';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "LIST_AGREED_OUTCOMES", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SUBMIT_OUTCOME_PROOF", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "VERIFY_OUTCOMES", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "CONFIRM_OUTCOME_CHECK", "phase": "CONFIRM", "sortOrder": 1}]'::jsonb WHERE code = 'OUTCOME_CHECK';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "UPLOAD_AUDIT_RESULT", "phase": null, "sortOrder": 1}, {"metaTaskCode": "RECORD_AUDIT_CONCLUSION", "phase": null, "sortOrder": 2}]'::jsonb WHERE code = 'INCOME_AUDIT';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "ENTER_OBJECTIVE_DATA", "phase": "PREPARE", "sortOrder": 9}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "REVIEW_SIGNOFF", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb WHERE code = 'FINAL_ACCEPT_REVIEW';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "PUBLISH_COLLECTION_LIST", "phase": null, "sortOrder": 1}, {"metaTaskCode": "SUBMIT_DELIVERY_MATERIALS", "phase": null, "sortOrder": 2}, {"metaTaskCode": "CONFIRM_COLLECTION", "phase": null, "sortOrder": 3}]'::jsonb WHERE code = 'OUTCOME_COLLECTION';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "UPLOAD_CAPABILITY_LIST", "phase": null, "sortOrder": 1}, {"metaTaskCode": "MATCH_CAPABILITY_CATALOG", "phase": null, "sortOrder": 2}, {"metaTaskCode": "RECORD_INTAKE", "phase": null, "sortOrder": 3}]'::jsonb WHERE code = 'CAPABILITY_INTAKE';
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "MONTHLY_SCOPE", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "MONTHLY_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "SUBMIT_MONTHLY_REPORT", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "MONTHLY_EVALUATE", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "MONTHLY_BULLETIN", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "MONTHLY_CONFIRM", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb WHERE code = 'MONTHLY_CHECK';
