-- 2026-12-29：材料清单的发布与提交（规则见 DOC-02 §4.2、§8.2，结构见 DOC-06 §3.21）。
-- 元任务模板与元任务加「材料清单」：发布清单（PUBLISH_LIST，办理即发布任务的材料清单）、
-- 按清单提交（SUBMIT_BY_LIST，完成时检查本项目必需的材料都已提交），其余为空。
-- 预设的发布与提交类元任务模板按编码写入；已建任务上的元任务不回填（旧数据可以清理后重建）。

ALTER TABLE meta_task_template ADD COLUMN IF NOT EXISTS material_role VARCHAR(16)
  CHECK (material_role IN ('PUBLISH_LIST', 'SUBMIT_BY_LIST'));
ALTER TABLE meta_task ADD COLUMN IF NOT EXISTS material_role VARCHAR(16)
  CHECK (material_role IN ('PUBLISH_LIST', 'SUBMIT_BY_LIST'));

UPDATE meta_task_template SET material_role = 'PUBLISH_LIST'
  WHERE code IN ('PUBLISH_MATERIAL_REQ', 'PUBLISH_TEST_REQ', 'PUBLISH_COLLECTION_LIST', 'MONTHLY_NOTICE');
UPDATE meta_task_template SET material_role = 'SUBMIT_BY_LIST'
  WHERE code IN ('SUBMIT_REVIEW_MATERIALS', 'SUBMIT_TEST_BUILD', 'SUBMIT_MONTHLY_REPORT',
                 'SUBMIT_OUTCOME_PROOF', 'SUBMIT_DELIVERY_MATERIALS', 'UPLOAD_CAPABILITY_LIST');
