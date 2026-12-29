-- 2026-12-29：元任务的适用条件、完成方式与通知；评审通用流程（规则见 DOC-02 §4.2、§8.1，结构见 DOC-06 §3.15）。
-- 元任务的完成条件与通知由文字改为选项：完成方式（提供资料后完成、执行人确认完成、系统完成），
-- 通知对象与时机；原文字移入说明。会议室准备、评审签字、录入客观数据加上适用条件，评审时按所选的
-- 评审模型与评分模型判断。评审共用一套通用流程，原样未改的评审模板改为沿用；初验测试改为先静态、后动态。
ALTER TABLE meta_task_template ADD COLUMN condition VARCHAR(24) CHECK (condition IS NULL OR condition IN ('FORMAL_MEETING', 'SIGNED_MATERIAL', 'RUBRIC_HAS_OBJECTIVE'));
ALTER TABLE meta_task_template ADD COLUMN completion_mode VARCHAR(12) NOT NULL DEFAULT 'CONFIRMED' CHECK (completion_mode IN ('PROVIDED', 'CONFIRMED', 'SYSTEM'));
ALTER TABLE meta_task_template ADD COLUMN notify_roles_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE meta_task_template ADD COLUMN notify_at VARCHAR(8) CHECK (notify_at IS NULL OR notify_at IN ('START', 'DONE'));
ALTER TABLE meta_task_template ADD COLUMN note TEXT;

-- 原完成条件移入说明；新增的元任务按执行人员与资料定完成方式，原通知文字一并移入说明
UPDATE meta_task_template SET note = completion;
UPDATE meta_task_template SET completion_mode = CASE
    WHEN actor = 'SYSTEM' THEN 'SYSTEM'
    WHEN provides_json <> '[]'::jsonb THEN 'PROVIDED'
    ELSE 'CONFIRMED'
  END;
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies)
WHERE notifies IS NOT NULL AND code NOT IN ('INIT_NOTICE', 'INIT_REQUIREMENTS', 'SET_PARTICIPANTS', 'SCHEDULE_NOTICE', 'ROOM_PREP', 'PUBLISH_MATERIAL_REQ', 'SUBMIT_REVIEW_MATERIALS', 'SELECT_EXPERTS', 'SELECT_REVIEW_MODEL', 'CONFIRM_RUBRIC', 'ENTER_OBJECTIVE_DATA', 'EXPERT_SCORING', 'SCORE_SUMMARY', 'REVIEW_SIGNOFF', 'RECORD_REVIEW_RESULT', 'INIT_APPROVAL_CONTRACT', 'RECORD_INIT_RESULT', 'MONTHLY_SCOPE', 'MONTHLY_NOTICE', 'SUBMIT_MONTHLY_REPORT', 'MONTHLY_EVALUATE', 'MONTHLY_BULLETIN', 'MONTHLY_CONFIRM', 'PUBLISH_TEST_REQ', 'SUBMIT_TEST_BUILD', 'STATIC_TEST', 'DYNAMIC_TEST', 'UPLOAD_TEST_REPORT', 'CONFIRM_INITIAL_TEST', 'LIST_AGREED_OUTCOMES', 'SUBMIT_OUTCOME_PROOF', 'VERIFY_OUTCOMES', 'CONFIRM_OUTCOME_CHECK', 'UPLOAD_AUDIT_RESULT', 'RECORD_AUDIT_CONCLUSION', 'PUBLISH_COLLECTION_LIST', 'SUBMIT_DELIVERY_MATERIALS', 'CONFIRM_COLLECTION', 'UPLOAD_CAPABILITY_LIST', 'MATCH_CAPABILITY_CATALOG', 'RECORD_INTAKE');

-- 预设元任务的适用条件、完成方式与通知；通知文字改过的照样移入说明
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'INIT_NOTICE';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'INIT_NOTICE' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'INIT_REQUIREMENTS';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'INIT_REQUIREMENTS' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'SET_PARTICIPANTS';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SET_PARTICIPANTS' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER", "EXPERT"]'::jsonb, notify_at = 'DONE' WHERE code = 'SCHEDULE_NOTICE';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SCHEDULE_NOTICE' AND notifies IS NOT NULL AND notifies <> '项目人员、专家';
UPDATE meta_task_template SET condition = 'FORMAL_MEETING', completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'ROOM_PREP';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'ROOM_PREP' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'PUBLISH_MATERIAL_REQ';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'PUBLISH_MATERIAL_REQ' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["BIZ_ADMIN"]'::jsonb, notify_at = 'DONE' WHERE code = 'SUBMIT_REVIEW_MATERIALS';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SUBMIT_REVIEW_MATERIALS' AND notifies IS NOT NULL AND notifies <> '业务管理员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'SYSTEM', notify_roles_json = '["EXPERT"]'::jsonb, notify_at = 'DONE' WHERE code = 'SELECT_EXPERTS';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SELECT_EXPERTS' AND notifies IS NOT NULL AND notifies <> '专家';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'SYSTEM', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'SELECT_REVIEW_MODEL';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SELECT_REVIEW_MODEL' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'SYSTEM', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'CONFIRM_RUBRIC';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'CONFIRM_RUBRIC' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = 'RUBRIC_HAS_OBJECTIVE', completion_mode = 'SYSTEM', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'ENTER_OBJECTIVE_DATA';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'ENTER_OBJECTIVE_DATA' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'SYSTEM', notify_roles_json = '["BIZ_ADMIN"]'::jsonb, notify_at = 'DONE' WHERE code = 'EXPERT_SCORING';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'EXPERT_SCORING' AND notifies IS NOT NULL AND notifies <> '业务管理员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'SYSTEM', notify_roles_json = '["BIZ_ADMIN"]'::jsonb, notify_at = 'DONE' WHERE code = 'SCORE_SUMMARY';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SCORE_SUMMARY' AND notifies IS NOT NULL AND notifies <> '业务管理员';
UPDATE meta_task_template SET condition = 'SIGNED_MATERIAL', completion_mode = 'PROVIDED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'REVIEW_SIGNOFF';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'REVIEW_SIGNOFF' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'RECORD_REVIEW_RESULT';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'RECORD_REVIEW_RESULT' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'INIT_APPROVAL_CONTRACT';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'INIT_APPROVAL_CONTRACT' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'RECORD_INIT_RESULT';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'RECORD_INIT_RESULT' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'MONTHLY_SCOPE';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'MONTHLY_SCOPE' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'MONTHLY_NOTICE';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'MONTHLY_NOTICE' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["BIZ_ADMIN"]'::jsonb, notify_at = 'DONE' WHERE code = 'SUBMIT_MONTHLY_REPORT';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SUBMIT_MONTHLY_REPORT' AND notifies IS NOT NULL AND notifies <> '业务管理员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'MONTHLY_EVALUATE';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'MONTHLY_EVALUATE' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'MONTHLY_BULLETIN';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'MONTHLY_BULLETIN' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'MONTHLY_CONFIRM';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'MONTHLY_CONFIRM' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'PUBLISH_TEST_REQ';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'PUBLISH_TEST_REQ' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["BIZ_ADMIN"]'::jsonb, notify_at = 'DONE' WHERE code = 'SUBMIT_TEST_BUILD';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SUBMIT_TEST_BUILD' AND notifies IS NOT NULL AND notifies <> '业务管理员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'STATIC_TEST';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'STATIC_TEST' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'DYNAMIC_TEST';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'DYNAMIC_TEST' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'UPLOAD_TEST_REPORT';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'UPLOAD_TEST_REPORT' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'CONFIRM_INITIAL_TEST';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'CONFIRM_INITIAL_TEST' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'LIST_AGREED_OUTCOMES';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'LIST_AGREED_OUTCOMES' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["BIZ_ADMIN"]'::jsonb, notify_at = 'DONE' WHERE code = 'SUBMIT_OUTCOME_PROOF';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SUBMIT_OUTCOME_PROOF' AND notifies IS NOT NULL AND notifies <> '业务管理员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'VERIFY_OUTCOMES';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'VERIFY_OUTCOMES' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'CONFIRM_OUTCOME_CHECK';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'CONFIRM_OUTCOME_CHECK' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'UPLOAD_AUDIT_RESULT';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'UPLOAD_AUDIT_RESULT' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'RECORD_AUDIT_CONCLUSION';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'RECORD_AUDIT_CONCLUSION' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'PUBLISH_COLLECTION_LIST';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'PUBLISH_COLLECTION_LIST' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["BIZ_ADMIN"]'::jsonb, notify_at = 'DONE' WHERE code = 'SUBMIT_DELIVERY_MATERIALS';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'SUBMIT_DELIVERY_MATERIALS' AND notifies IS NOT NULL AND notifies <> '业务管理员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'CONFIRM_COLLECTION';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'CONFIRM_COLLECTION' AND notifies IS NOT NULL AND notifies <> '项目人员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'PROVIDED', notify_roles_json = '["BIZ_ADMIN"]'::jsonb, notify_at = 'DONE' WHERE code = 'UPLOAD_CAPABILITY_LIST';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'UPLOAD_CAPABILITY_LIST' AND notifies IS NOT NULL AND notifies <> '业务管理员';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '[]'::jsonb, notify_at = NULL WHERE code = 'MATCH_CAPABILITY_CATALOG';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'MATCH_CAPABILITY_CATALOG' AND notifies IS NOT NULL AND notifies <> '';
UPDATE meta_task_template SET condition = NULL, completion_mode = 'CONFIRMED', notify_roles_json = '["PROJECT_MEMBER"]'::jsonb, notify_at = 'DONE' WHERE code = 'RECORD_INTAKE';
UPDATE meta_task_template SET note = CONCAT_WS('；', note, '通知：' || notifies) WHERE code = 'RECORD_INTAKE' AND notifies IS NOT NULL AND notifies <> '项目人员';
ALTER TABLE meta_task_template DROP COLUMN completion;
ALTER TABLE meta_task_template DROP COLUMN notifies;

-- 评审通用流程
CREATE TABLE IF NOT EXISTS common_flow (
  task_kind              VARCHAR(24) PRIMARY KEY CHECK (task_kind IN ('REVIEW')),
  preset_meta_tasks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by             UUID REFERENCES sys_user(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO common_flow (task_kind, preset_meta_tasks_json) VALUES ('REVIEW', '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "ENTER_OBJECTIVE_DATA", "phase": "PREPARE", "sortOrder": 9}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "REVIEW_SIGNOFF", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb);

-- 评审模板沿用通用流程：没有预设的、预设与迁移写入时一样的改为沿用；改过的保留自己的一套
ALTER TABLE task_template ADD COLUMN uses_common_flow BOOLEAN NOT NULL DEFAULT FALSE;
UPDATE task_template SET uses_common_flow = TRUE, preset_meta_tasks_json = '[]'::jsonb
WHERE task_kind = 'REVIEW' AND (preset_meta_tasks_json = '[]'::jsonb
  OR (code = 'INIT_TECH_REVIEW' AND preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 1}]'::jsonb)
  OR (code = 'INIT_BIZ_REVIEW' AND preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 1}]'::jsonb)
  OR (code = 'INIT_REVIEW' AND preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "REVIEW_SIGNOFF", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb)
  OR (code = 'DESIGN_REVIEW' AND preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 1}]'::jsonb)
  OR (code = 'PRE_ACCEPT_REVIEW' AND preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "ENTER_OBJECTIVE_DATA", "phase": "PREPARE", "sortOrder": 9}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "REVIEW_SIGNOFF", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb)
  OR (code = 'FINAL_ACCEPT_REVIEW' AND preset_meta_tasks_json = '[{"metaTaskCode": "SET_PARTICIPANTS", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SCHEDULE_NOTICE", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "ROOM_PREP", "phase": "PREPARE", "sortOrder": 3}, {"metaTaskCode": "PUBLISH_MATERIAL_REQ", "phase": "PREPARE", "sortOrder": 4}, {"metaTaskCode": "SUBMIT_REVIEW_MATERIALS", "phase": "PREPARE", "sortOrder": 5}, {"metaTaskCode": "SELECT_EXPERTS", "phase": "PREPARE", "sortOrder": 6}, {"metaTaskCode": "SELECT_REVIEW_MODEL", "phase": "PREPARE", "sortOrder": 7}, {"metaTaskCode": "CONFIRM_RUBRIC", "phase": "PREPARE", "sortOrder": 8}, {"metaTaskCode": "ENTER_OBJECTIVE_DATA", "phase": "PREPARE", "sortOrder": 9}, {"metaTaskCode": "EXPERT_SCORING", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "SCORE_SUMMARY", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "REVIEW_SIGNOFF", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "RECORD_REVIEW_RESULT", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb));

-- 初验测试：先静态测试，后动态测试（预设未改过时）
UPDATE task_template SET preset_meta_tasks_json = '[{"metaTaskCode": "PUBLISH_TEST_REQ", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SUBMIT_TEST_BUILD", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "STATIC_TEST", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "DYNAMIC_TEST", "phase": "EXECUTE", "sortOrder": 2}, {"metaTaskCode": "UPLOAD_TEST_REPORT", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "CONFIRM_INITIAL_TEST", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb
WHERE code = 'INITIAL_TEST' AND preset_meta_tasks_json = '[{"metaTaskCode": "PUBLISH_TEST_REQ", "phase": "PREPARE", "sortOrder": 1}, {"metaTaskCode": "SUBMIT_TEST_BUILD", "phase": "PREPARE", "sortOrder": 2}, {"metaTaskCode": "STATIC_TEST", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "DYNAMIC_TEST", "phase": "EXECUTE", "sortOrder": 1}, {"metaTaskCode": "UPLOAD_TEST_REPORT", "phase": "CONFIRM", "sortOrder": 1}, {"metaTaskCode": "CONFIRM_INITIAL_TEST", "phase": "CONFIRM", "sortOrder": 2}]'::jsonb;
