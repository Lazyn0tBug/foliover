-- foliover:foreign-keys-off
-- 2026-12-31：立项确认与立项退回/撤回（规则见 DOC-02 §6.1、§8.2，结构见 DOC-06）。
-- confirmation 表扩展两类登记：
--   - INITIATION_CONFIRMATION（立项确认：INITIATED 已立项 / NOT_INITIATED 未立项）
--   - INITIATION_TERMINATION（立项终止：RETURNED 业务管理员退回 / WITHDRAWN 项目负责人撤回）
-- 存量项目：已经通过决定性立项评审确认的，自动补登一条 INITIATION_CONFIRMATION（INITIATED / MIGRATED），
-- 保持留在日常管理；之后新建的项目一律以立项确认登记为准。

CREATE TABLE confirmation_new (
  id                    TEXT PRIMARY KEY,
  kind                  TEXT NOT NULL CHECK (
    kind IN ('REVIEW_RESULT', 'RESEARCH_TERMINATION', 'INITIATION_CONFIRMATION', 'INITIATION_TERMINATION')
  ),
  target_type           TEXT NOT NULL CHECK (target_type IN ('REVIEW_ROUND', 'PROJECT')),
  target_id             TEXT NOT NULL,
  project_id            TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
  result                TEXT NOT NULL,
  basis                 TEXT CHECK (basis IS NULL OR basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT', 'MIGRATED')),
  material_refs_json    TEXT NOT NULL DEFAULT '[]',
  note                  TEXT,
  supersedes_id         TEXT UNIQUE REFERENCES confirmation_new(id),
  registered_by         TEXT NOT NULL REFERENCES sys_user(id),
  registered_at         TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (
    (kind = 'REVIEW_RESULT' AND target_type = 'REVIEW_ROUND' AND result IN ('PASSED', 'FAILED'))
    OR (kind = 'RESEARCH_TERMINATION' AND target_type = 'PROJECT' AND result IN ('TERMINATED', 'REVOKED'))
    OR (kind = 'INITIATION_CONFIRMATION' AND target_type = 'PROJECT' AND result IN ('INITIATED', 'NOT_INITIATED'))
    OR (kind = 'INITIATION_TERMINATION' AND target_type = 'PROJECT' AND result IN ('RETURNED', 'WITHDRAWN'))
  )
);

INSERT INTO confirmation_new
  (id, kind, target_type, target_id, project_id, result, basis, material_refs_json, note,
   supersedes_id, registered_by, registered_at)
SELECT id, kind, target_type, target_id, project_id, result, basis, material_refs_json, note,
       supersedes_id, registered_by, registered_at
FROM confirmation;

DROP TABLE confirmation;
ALTER TABLE confirmation_new RENAME TO confirmation;
CREATE INDEX idx_confirmation_target ON confirmation (target_type, target_id);
CREATE INDEX idx_confirmation_project ON confirmation (project_id, kind);

-- 存量已通过决定性立项评审并确认的项目，补登立项确认（已立项）
INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, basis, note,
                          registered_by, registered_at)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       'INITIATION_CONFIRMATION', 'PROJECT', a.project_id, a.project_id, 'INITIATED', 'MIGRATED',
       '迁移补登：立项确认上线前已通过立项评审',
       COALESCE(MIN(c.registered_by), MIN(a.created_by)),
       COALESCE(MIN(c.registered_at), datetime('now'))
FROM activity a
JOIN review r ON r.id = a.review_id
LEFT JOIN review_model m ON m.id = r.review_model_id
JOIN review_execution e ON e.activity_id = a.id AND e.is_revoked = 0 AND e.outcome = 'PASSED'
JOIN confirmation c ON c.kind = 'REVIEW_RESULT' AND c.target_type = 'REVIEW_ROUND' AND c.target_id = e.id
  AND NOT EXISTS (SELECT 1 FROM confirmation s WHERE s.supersedes_id = c.id)
WHERE a.activity_type = 'REVIEW' AND a.stage_code = 'INITIATION'
  AND COALESCE(json_extract(r.review_rule_json, '$.nature'), m.nature, 'DECISIVE') = 'DECISIVE'
  AND NOT EXISTS (
    SELECT 1 FROM confirmation ic
    WHERE ic.project_id = a.project_id
      AND ic.kind IN ('INITIATION_CONFIRMATION', 'INITIATION_TERMINATION')
  )
GROUP BY a.project_id;
