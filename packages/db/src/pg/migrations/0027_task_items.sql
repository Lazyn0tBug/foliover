-- 2026-12-29：任务按项目拆分，元任务的调整与完成（规则见 DOC-02 §4.2、§8.2，结构见 DOC-06 §3.17）。
-- 项目集里的每个任务（研发管理与环节除外）在每个项目上各有一份任务项：项目人员只办本项目的那一份，
-- 业务管理员标记各项目完成，全部项目完成任务才完成；立项未通过等项目可以移出任务，移出的不计入。
-- 元任务记完成情况：业务管理员的元任务在任务上完成一次，项目人员的元任务按项目完成。
-- 元任务加必要性（只防误删，默认不必要）与通知范围（项目人员：负责人或全部成员；业务管理员：
-- 全部或指定的人）。已有的项目集在这里为每个任务补上各项目的任务项。

ALTER TABLE meta_task ADD COLUMN is_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE meta_task ADD COLUMN notify_member_scope VARCHAR(8) NOT NULL DEFAULT 'ALL' CHECK (notify_member_scope IN ('OWNER', 'ALL'));
ALTER TABLE meta_task ADD COLUMN notify_admin_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS task_item (
  task_id               UUID NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  project_id            UUID NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  completed_at          TIMESTAMPTZ,
  completed_by          UUID REFERENCES sys_user(id),
  removed_at            TIMESTAMPTZ,
  removed_by            UUID REFERENCES sys_user(id),
  removed_reason        TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (task_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_task_item_project ON task_item (project_id);

CREATE TABLE IF NOT EXISTS meta_task_progress (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meta_task_id          UUID NOT NULL REFERENCES meta_task(id) ON DELETE CASCADE,
  project_id            UUID REFERENCES project(id) ON DELETE CASCADE,
  completed_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_by          UUID REFERENCES sys_user(id),
  note                  TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_meta_task_progress ON meta_task_progress (meta_task_id, COALESCE(project_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_meta_task_progress_project ON meta_task_progress (project_id);

INSERT INTO task_item (task_id, project_id)
SELECT t.id, p.id
FROM task t
JOIN project p ON p.project_set_id = t.project_set_id
WHERE t.task_kind NOT IN ('MANAGEMENT', 'STAGE');
