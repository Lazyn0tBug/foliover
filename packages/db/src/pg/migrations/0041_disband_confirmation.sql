-- 2026-12-31：拆散 confirmation 上帝表（规则见 DOC-02 §4.1/§4.2/§4.3/§4.4，结构见 DOC-06 §3.29）。
-- 1. 新建 task_item_conclusion（任务项结论，支持 supersedes_id 更正链）
-- 2. 新建 project_termination（项目终止登记，单项目至多一条，不可撤销）
-- 3. review_execution 增加自持确认列（confirm_basis / confirm_material_refs_json / confirm_note / confirmed_by / confirmed_at）
-- 4. check_round 增加自持确认列（confirmed_by / confirmed_at）
-- 5. 无损迁移存量 10 类 confirmation 数据后删除 confirmation 表

CREATE TABLE IF NOT EXISTS task_item_conclusion (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id             UUID REFERENCES task(id) ON DELETE SET NULL,
  project_id          UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  conclusion_kind     VARCHAR(40) NOT NULL CHECK (conclusion_kind IN (
                        'INITIATION_CONFIRMATION',
                        'INITIAL_TEST_CONFIRMATION',
                        'OUTCOME_CHECK_CONFIRMATION',
                        'INCOME_AUDIT_CONFIRMATION',
                        'OUTCOME_COLLECTION_CONFIRMATION',
                        'GENERAL_CONCLUSION'
                      )),
  result              VARCHAR(32) NOT NULL,
  material_refs_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  note                TEXT,
  supersedes_id       UUID UNIQUE REFERENCES task_item_conclusion(id),
  registered_by       UUID NOT NULL REFERENCES sys_user(id),
  registered_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS project_termination (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          UUID NOT NULL UNIQUE REFERENCES project(id) ON DELETE CASCADE,
  termination_kind    VARCHAR(32) NOT NULL CHECK (termination_kind IN (
                        'RESEARCH_TERMINATION',
                        'INITIATION_RETURN',
                        'INITIATION_WITHDRAW'
                      )),
  reason              TEXT NOT NULL,
  material_refs_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  registered_by       UUID NOT NULL REFERENCES sys_user(id),
  registered_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE review_execution
  ADD COLUMN IF NOT EXISTS confirm_basis VARCHAR(32)
    CHECK (confirm_basis IS NULL OR confirm_basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED')),
  ADD COLUMN IF NOT EXISTS confirm_material_refs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS confirm_note TEXT,
  ADD COLUMN IF NOT EXISTS confirmed_by UUID REFERENCES sys_user(id),
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;

ALTER TABLE check_round
  ADD COLUMN IF NOT EXISTS confirmed_by UUID REFERENCES sys_user(id),
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;

-- 迁移 5 类任务项结论到 task_item_conclusion（先置空 supersedes_id，再回填更正链，避免同时间戳 UUID 乱序撞自引用外键）
INSERT INTO task_item_conclusion
  (id, task_id, project_id, conclusion_kind, result, material_refs_json, note, supersedes_id, registered_by, registered_at)
SELECT
  c.id,
  (SELECT t.id FROM task t
   JOIN project p ON p.project_set_id = t.project_set_id
   WHERE p.id = c.project_id
     AND t.template_code = CASE c.kind
       WHEN 'INITIATION_CONFIRMATION' THEN 'INITIATION_CONFIRM'
       WHEN 'INITIAL_TEST_CONFIRMATION' THEN 'INITIAL_TEST'
       WHEN 'OUTCOME_CHECK_CONFIRMATION' THEN 'OUTCOME_CHECK'
       WHEN 'INCOME_AUDIT_CONFIRMATION' THEN 'INCOME_AUDIT'
       WHEN 'OUTCOME_COLLECTION_CONFIRMATION' THEN 'OUTCOME_COLLECTION'
     END
   LIMIT 1),
  c.project_id,
  c.kind,
  c.result,
  c.material_refs_json,
  c.note,
  NULL,
  c.registered_by,
  c.registered_at
FROM confirmation c
WHERE c.kind IN (
  'INITIATION_CONFIRMATION',
  'INITIAL_TEST_CONFIRMATION',
  'OUTCOME_CHECK_CONFIRMATION',
  'INCOME_AUDIT_CONFIRMATION',
  'OUTCOME_COLLECTION_CONFIRMATION'
)
  AND c.project_id IS NOT NULL;

UPDATE task_item_conclusion t
SET supersedes_id = c.supersedes_id
FROM confirmation c
WHERE c.id = t.id AND c.supersedes_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_task_item_conclusion_tp
  ON task_item_conclusion (task_id, project_id);
CREATE INDEX IF NOT EXISTS idx_task_item_conclusion_project
  ON task_item_conclusion (project_id, conclusion_kind);
CREATE UNIQUE INDEX IF NOT EXISTS uq_task_item_conclusion_root
  ON task_item_conclusion (project_id, conclusion_kind)
  WHERE supersedes_id IS NULL;

-- 迁移有效的研发中止与立项退回/撤回到 project_termination（历史已撤销的研发中止不迁入）
INSERT INTO project_termination
  (id, project_id, termination_kind, reason, material_refs_json, registered_by, registered_at)
SELECT
  c.id,
  c.project_id,
  CASE
    WHEN c.kind = 'RESEARCH_TERMINATION' THEN 'RESEARCH_TERMINATION'
    WHEN c.result = 'RETURNED' THEN 'INITIATION_RETURN'
    ELSE 'INITIATION_WITHDRAW'
  END,
  COALESCE(NULLIF(btrim(c.note), ''), '历史迁移终止记录'),
  c.material_refs_json,
  c.registered_by,
  c.registered_at
FROM confirmation c
WHERE c.project_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
  AND (
    (c.kind = 'RESEARCH_TERMINATION' AND c.result = 'TERMINATED')
    OR (c.kind = 'INITIATION_TERMINATION' AND c.result IN ('RETURNED', 'WITHDRAWN'))
  )
ORDER BY c.registered_at DESC, c.id DESC
ON CONFLICT (project_id) DO NOTHING;

-- 迁移有效的评审轮次确认到 review_execution
UPDATE review_execution e
SET
  confirm_basis = c.basis,
  confirm_material_refs_json = c.material_refs_json,
  confirm_note = c.note,
  confirmed_by = c.registered_by,
  confirmed_at = c.registered_at
FROM (
  SELECT DISTINCT ON (target_id)
    target_id, basis, material_refs_json, note, registered_by, registered_at
  FROM confirmation c
  WHERE c.kind = 'REVIEW_RESULT' AND c.target_type = 'REVIEW_ROUND'
    AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
  ORDER BY target_id, registered_at DESC, id DESC
) c
WHERE e.id = c.target_id;

-- 迁移有效的月报检查轮次确认到 check_round
UPDATE check_round r
SET
  confirmed_by = c.registered_by,
  confirmed_at = c.registered_at
FROM (
  SELECT DISTINCT ON (target_id)
    target_id, registered_by, registered_at
  FROM confirmation c
  WHERE c.kind = 'MONTHLY_CHECK_CONFIRMATION' AND c.target_type = 'CHECK_ROUND'
    AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
  ORDER BY target_id, registered_at DESC, id DESC
) c
WHERE r.id = c.target_id;

-- 存量 CAPABILITY_INTAKE_CONFIRMATION 随能力入库脱离主线，写入归档审计说明
INSERT INTO business_audit_log
  (trace_id, actor_id, actor_role, action, target_type, target_id, reason, diff_snapshot, created_at)
SELECT
  'migration-0041',
  c.registered_by,
  'SYSTEM',
  'CAPABILITY_INTAKE_CONFIRMATION_ARCHIVED',
  'PROJECT',
  COALESCE(c.project_id, c.target_id),
  '架构解耦迁移归档：能力入库脱离研发主线',
  jsonb_build_object('confirmationId', c.id, 'result', c.result, 'note', c.note, 'registeredAt', c.registered_at),
  c.registered_at
FROM confirmation c
WHERE c.kind = 'CAPABILITY_INTAKE_CONFIRMATION';

DROP TABLE IF EXISTS confirmation;
