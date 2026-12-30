-- 2026-12-29：确认登记（规则见 DOC-02 §4.2、§6.1、§6.2，结构见 DOC-06 §3.25）。
-- 一张通用的确认登记表，只增不改：登记错了新增一条更正，指向上一条，上一条即为已更正。
-- 现在登记两类：评审确认（每一次出分后，按评审规则的确认依据确认这一次的结果）与研发中止
-- （业务管理员在项目上登记，撤销即更正为已撤销）。立项确认与检查确认以后接入。
-- 依据资料记下当时的标题与版本（资料清理后仍可查看登记时的依据）。
-- 旧数据：已出分、未作废的每一次补登评审确认（依据为迁移补登）；从前因系统设计、初验或终验
-- 评审次数用尽、该环节又没有通过而被推成研发中止的项目，补登研发中止，没有结论的评审项关闭。

CREATE TABLE confirmation (
  id                    TEXT PRIMARY KEY,
  kind                  TEXT NOT NULL CHECK (kind IN ('REVIEW_RESULT', 'RESEARCH_TERMINATION')),
  target_type           TEXT NOT NULL CHECK (target_type IN ('REVIEW_ROUND', 'PROJECT')),
  target_id             TEXT NOT NULL,
  project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  result                TEXT NOT NULL,
  basis                 TEXT CHECK (basis IS NULL OR basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED')),
  material_refs_json    TEXT NOT NULL DEFAULT '[]',
  note                  TEXT,
  supersedes_id         TEXT UNIQUE REFERENCES confirmation(id),
  registered_by         TEXT NOT NULL REFERENCES sys_user(id),
  registered_at         TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (
    (kind = 'REVIEW_RESULT' AND target_type = 'REVIEW_ROUND' AND result IN ('PASSED', 'FAILED'))
    OR (kind = 'RESEARCH_TERMINATION' AND target_type = 'PROJECT' AND result IN ('TERMINATED', 'REVOKED'))
  )
);
CREATE INDEX idx_confirmation_target ON confirmation (target_type, target_id);
CREATE INDEX idx_confirmation_project ON confirmation (project_id, kind);

-- 已出分、未作废的每一次补登评审确认
INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis, note,
                          registered_by, registered_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       'REVIEW_RESULT', 'REVIEW_ROUND', e.id, a.project_id, e.outcome, 'MIGRATED',
       '迁移补登：确认登记上线前已出分',
       COALESCE(e.completed_by, e.created_by), COALESCE(e.completed_at, e.updated_at)
FROM review_execution e
JOIN activity a ON a.id = e.activity_id
WHERE e.lifecycle_status = 'COMPLETED' AND e.is_revoked = 0 AND e.outcome IS NOT NULL;

-- 从前被推成研发中止的项目：系统设计、初验或终验的决定性评审项次数用尽，该环节没有通过
CREATE TEMP TABLE terminated_project AS
SELECT a.project_id, MIN(e.id) AS execution_id
FROM activity a
JOIN review r ON r.id = a.review_id
LEFT JOIN review_model m ON m.id = r.review_model_id
JOIN review_execution e ON e.id = a.current_execution_id
WHERE a.activity_type = 'REVIEW' AND a.status = 'FAILED_FINAL'
  AND a.stage_code IN ('DAILY', 'INITIAL_ACCEPTANCE', 'FINAL_ACCEPTANCE')
  AND COALESCE(json_extract(r.review_rule_json, '$.nature'), m.nature, 'DECISIVE') = 'DECISIVE'
  AND NOT EXISTS (
    SELECT 1 FROM activity p
    JOIN review pr ON pr.id = p.review_id
    LEFT JOIN review_model pm ON pm.id = pr.review_model_id
    WHERE p.project_id = a.project_id AND p.stage_code = a.stage_code AND p.status = 'PASSED'
      AND COALESCE(json_extract(pr.review_rule_json, '$.nature'), pm.nature, 'DECISIVE') = 'DECISIVE')
GROUP BY a.project_id;

INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, note,
                          registered_by, registered_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       'RESEARCH_TERMINATION', 'PROJECT', t.project_id, t.project_id, 'TERMINATED',
       '迁移补登：评审次数用尽仍未通过',
       COALESCE(e.completed_by, e.created_by), COALESCE(e.completed_at, e.updated_at)
FROM terminated_project t
JOIN review_execution e ON e.id = t.execution_id;

-- 这些项目没有结论的评审项关闭
UPDATE activity SET status = 'CLOSED', updated_at = datetime('now')
WHERE activity_type = 'REVIEW' AND status IN ('PENDING', 'FAILED_RETRYABLE')
  AND project_id IN (SELECT project_id FROM terminated_project);

DROP TABLE terminated_project;
