-- 2026-12-29：评审接入评审任务（规则见 DOC-02 §4.2、§8.2，结构见 DOC-06 §3.19）。
-- 一个评审任务对应一个评审：评审记下所属的评审任务，项目集由任务而来；评审的范围就是任务里没有移出的项目。
-- 已有的评审按项目集与评审种类，依次接到同种的评审任务上；同一种评审有几个，就照模板增加几个任务，
-- 名称用评审的标题，连同预设元任务与材料清单。项目集里没有参加这个评审的项目，在任务里记为移出，
-- 原因为「未参加此评审」；已有结论的评审项记为完成。已开评的评审，任务记为已开始。
-- 没有评审项的评审接到默认项目集（没有时取排序第一的项目集）；没有任何项目集时不接。
-- 还没有评审的评审任务，照建立时的做法建立评审：标题取任务名称，评分模型取任务上的（复制其初始基线），
-- 任务里没有移出的项目各加一个评审项。
-- 项目集加入的项目一律进入还没有完成的任务，评审任务也一样，评审随之加评审项；
-- 任务模板与任务上的「进行中可加入项目」不再起作用，删去这一列。

-- 不设外键：任务引用评分模型、评分模型引用评审，再加评审引用任务会成环，复制脚本无法排序；
-- 任务废弃与项目集删除时由程序先删评审。
ALTER TABLE review ADD COLUMN task_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_review_task ON review (task_id);

-- 评审所属的项目集：评审项所属项目的项目集；没有评审项的取默认项目集
CREATE TEMP TABLE rv_set AS
SELECT r.id AS review_id, r.kind_code, r.title, r.status, r.created_by, r.created_at, r.review_code,
  COALESCE((SELECT MIN(p.project_set_id) FROM activity a JOIN project p ON p.id = a.project_id WHERE a.review_id = r.id),
    (SELECT id FROM project_set WHERE code = 'DEFAULT'),
    (SELECT id FROM project_set ORDER BY sort_order, created_at LIMIT 1)) AS project_set_id
FROM review r;
CREATE TEMP TABLE rv AS
SELECT review_id, kind_code, title, status, created_by, created_at, project_set_id,
  ROW_NUMBER() OVER (PARTITION BY project_set_id, kind_code ORDER BY created_at, review_code) AS rn
FROM rv_set WHERE project_set_id IS NOT NULL;
CREATE TEMP TABLE rv_task AS
SELECT id AS task_id, project_set_id, template_code,
  ROW_NUMBER() OVER (PARTITION BY project_set_id, template_code ORDER BY sort_order, created_at, id) AS rn
FROM task WHERE task_kind = 'REVIEW';
UPDATE review SET task_id = (
  SELECT k.task_id FROM rv JOIN rv_task k
    ON k.project_set_id = rv.project_set_id AND k.template_code = rv.kind_code AND k.rn = rv.rn
  WHERE rv.review_id = review.id
);

-- 同一种评审多出来的，照模板增加任务，名称用评审的标题
CREATE TEMP TABLE rv_new AS
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) AS task_id, rv.review_id, rv.project_set_id, rv.kind_code, rv.title, rv.rn,
  (SELECT par.id FROM task par JOIN task_template t ON t.code = rv.kind_code
    WHERE par.project_set_id = rv.project_set_id AND par.template_code = t.parent_code) AS parent_id
FROM rv JOIN review r ON r.id = rv.review_id
JOIN task_template tt ON tt.code = rv.kind_code AND tt.task_kind = 'REVIEW'
WHERE r.task_id IS NULL;
DELETE FROM rv_new WHERE parent_id IS NULL;
INSERT INTO task (id, project_set_id, template_code, parent_id, name, task_kind, sort_order,
  is_required, review_model_id, rubric_id, predecessor_ids_json)
SELECT n.task_id, n.project_set_id, t.code, n.parent_id, n.title, 'REVIEW',
  COALESCE((SELECT MAX(s.sort_order) FROM task s WHERE s.parent_id = n.parent_id), 0) + n.rn,
  0, t.default_review_model_id, t.default_rubric_id,
  COALESCE((SELECT f.predecessor_ids_json FROM rv_task k JOIN task f ON f.id = k.task_id
    WHERE k.project_set_id = n.project_set_id AND k.template_code = n.kind_code AND k.rn = 1), '[]')
FROM rv_new n JOIN task_template t ON t.code = n.kind_code;
UPDATE review SET task_id = (SELECT n.task_id FROM rv_new n WHERE n.review_id = review.id)
WHERE task_id IS NULL;
INSERT INTO meta_task (id, task_id, template_code, phase, sort_order, name, actor, provides_json,
  cites_json, condition, completion_mode, notify_roles_json, notify_at, note)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
  n.task_id, m.code, json_extract(j.value, '$.phase'), json_extract(j.value, '$.sortOrder'), m.name,
  m.actor, m.provides_json, m.cites_json, m.condition, m.completion_mode, m.notify_roles_json,
  m.notify_at, m.note
FROM rv_new n
JOIN task_template t ON t.code = n.kind_code
JOIN json_each(CASE WHEN t.uses_common_flow = 1
  THEN COALESCE((SELECT f.preset_meta_tasks_json FROM common_flow f WHERE f.task_kind = t.task_kind), '[]')
  ELSE t.preset_meta_tasks_json END) j
JOIN meta_task_template m ON m.code = json_extract(j.value, '$.metaTaskCode') AND m.is_active = 1;
INSERT INTO material_list (id, task_id, source_set_code)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))), n.task_id, ms.code
FROM rv_new n
JOIN task_template t ON t.code = n.kind_code
JOIN material_set ms ON ms.code = t.default_material_set_code AND ms.is_active = 1;
INSERT INTO material_list_entry (list_id, seq, material_kind_code, submitter, required, note)
SELECT l.id, e.seq, e.material_kind_code, mk.default_submitter, e.required, e.note
FROM material_list l
JOIN rv_new n ON n.task_id = l.task_id
JOIN material_set_entry e ON e.set_code = l.source_set_code
JOIN material_kind mk ON mk.code = e.material_kind_code;
INSERT INTO task_item (task_id, project_id)
SELECT n.task_id, p.id FROM rv_new n JOIN project p ON p.project_set_id = n.project_set_id;

-- 任务的评分模型取评审所用的评分模型
UPDATE task SET rubric_id = (
  SELECT b.rubric_id FROM review r JOIN rubric_baseline b ON b.review_id = r.id AND b.kind = 'REVIEW'
  WHERE r.task_id = task.id
)
WHERE EXISTS (
  SELECT 1 FROM review r JOIN rubric_baseline b ON b.review_id = r.id AND b.kind = 'REVIEW'
  WHERE r.task_id = task.id
);

-- 没有参加评审的项目记为移出；已有结论的评审项记为完成
UPDATE task_item SET removed_at = datetime('now'),
  removed_by = (SELECT r.created_by FROM review r WHERE r.task_id = task_item.task_id),
  removed_reason = '未参加此评审'
WHERE EXISTS (SELECT 1 FROM review r WHERE r.task_id = task_item.task_id)
  AND NOT EXISTS (
    SELECT 1 FROM review r JOIN activity a ON a.review_id = r.id
    WHERE r.task_id = task_item.task_id AND a.project_id = task_item.project_id
  );
UPDATE task_item SET completed_at = (
  SELECT a.updated_at FROM review r JOIN activity a ON a.review_id = r.id
  WHERE r.task_id = task_item.task_id AND a.project_id = task_item.project_id
)
WHERE removed_at IS NULL AND EXISTS (
  SELECT 1 FROM review r JOIN activity a ON a.review_id = r.id
  WHERE r.task_id = task_item.task_id AND a.project_id = task_item.project_id
    AND a.status IN ('PASSED', 'FAILED_FINAL', 'CLOSED')
);
UPDATE task SET started_at = COALESCE((
  SELECT MIN(e.created_at) FROM review r JOIN activity a ON a.review_id = r.id
  JOIN review_execution e ON e.activity_id = a.id
  WHERE r.task_id = task.id AND e.lifecycle_status <> 'PREPARING'
), (SELECT r.updated_at FROM review r WHERE r.task_id = task.id))
WHERE started_at IS NULL AND EXISTS (
  SELECT 1 FROM review r WHERE r.task_id = task.id AND r.status <> 'PLANNING'
);

-- 还没有评审的评审任务，照建立时的做法建立评审
CREATE TEMP TABLE rv_add AS
SELECT t.id AS task_id, lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) AS review_id, lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) AS baseline_id, t.name, t.template_code,
  t.rubric_id, t.project_set_id,
  COALESCE(CASE WHEN p.task_kind = 'STAGE' THEN p.template_code END,
           CASE WHEN g.task_kind = 'STAGE' THEN g.template_code END) AS stage_code,
  COALESCE(t.created_by, (SELECT r.created_by FROM review r ORDER BY r.created_at LIMIT 1),
           (SELECT u.id FROM sys_user u ORDER BY u.created_at LIMIT 1)) AS created_by,
  ROW_NUMBER() OVER (ORDER BY ps.sort_order, ps.created_at, t.sort_order, t.id) AS rn
FROM task t
JOIN project_set ps ON ps.id = t.project_set_id
LEFT JOIN task p ON p.id = t.parent_id
LEFT JOIN task g ON g.id = p.parent_id
WHERE t.task_kind = 'REVIEW' AND NOT EXISTS (SELECT 1 FROM review r WHERE r.task_id = t.id);
DELETE FROM rv_add WHERE created_by IS NULL
  OR stage_code IS NULL OR stage_code NOT IN (SELECT stage_code FROM stage_definition);
CREATE TEMP TABLE rv_code AS
SELECT CAST(strftime('%Y', 'now') AS INTEGER) AS y, MAX(COALESCE((SELECT last_seq FROM review_code_seq WHERE year = CAST(strftime('%Y', 'now') AS INTEGER)), 0), COALESCE((SELECT MAX(CAST(substr(review_code, 9) AS INTEGER)) FROM review WHERE review_code LIKE 'RV-' || CAST(strftime('%Y', 'now') AS INTEGER) || '-%' AND substr(review_code, 9) GLOB '[0-9]*'), 0)) AS base;
INSERT INTO review (id, review_code, title, kind_code, stage_code, task_id, materials_json, status, created_by)
SELECT a.review_id, 'RV-' || c.y || '-' || printf('%03d', c.base + a.rn), a.name, a.template_code, a.stage_code, a.task_id,
  '[]', 'PLANNING', a.created_by
FROM rv_add a CROSS JOIN rv_code c;
INSERT INTO review_code_seq (year, last_seq)
SELECT c.y, c.base + (SELECT COUNT(*) FROM rv_add) FROM rv_code c
WHERE EXISTS (SELECT 1 FROM rv_add)
ON CONFLICT (year) DO UPDATE SET last_seq = excluded.last_seq;
INSERT INTO rubric_baseline (id, rubric_id, kind, review_id, copied_from_baseline_id, source_type,
  source_meta_json, schema_json, sop_markdown, created_by)
SELECT a.baseline_id, ib.rubric_id, 'REVIEW', a.review_id, ib.id, 'CLONE', json_patch(ib.source_meta_json, json_object('copiedFromBaselineId', ib.id, 'copiedFromKind', 'INITIAL')),
  ib.schema_json, ib.sop_markdown, a.created_by
FROM rv_add a JOIN rubric_baseline ib ON ib.rubric_id = a.rubric_id AND ib.kind = 'INITIAL';
CREATE TEMP TABLE rv_item AS
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) AS activity_id, a.review_id, a.name, a.stage_code, a.created_by, ti.project_id,
  (SELECT b.id FROM rubric_baseline b WHERE b.review_id = a.review_id) AS baseline_id,
  (SELECT COUNT(*) FROM activity x WHERE x.project_id = ti.project_id AND x.stage_code = a.stage_code)
    + ROW_NUMBER() OVER (PARTITION BY ti.project_id, a.stage_code ORDER BY a.rn) AS sort_order
FROM rv_add a JOIN task_item ti ON ti.task_id = a.task_id AND ti.removed_at IS NULL;
INSERT INTO activity (id, project_id, activity_type, stage_code, stage_name, stage_order, title,
  sort_order, materials_json, status, created_by, review_id)
SELECT i.activity_id, i.project_id, 'REVIEW', i.stage_code, sd.name, sd.sort_order, i.name, i.sort_order,
  '[]', 'PENDING', i.created_by, i.review_id
FROM rv_item i JOIN stage_definition sd ON sd.stage_code = i.stage_code;
INSERT INTO review_activity_spec (activity_id, rubric_baseline_id, allow_retry, max_attempts, retry_score_caps_json)
SELECT i.activity_id, i.baseline_id,
  COALESCE(json_extract(b.schema_json, '$.defaultRetryPolicy.allowRetry'), 0),
  json_extract(b.schema_json, '$.defaultRetryPolicy.maxAttempts'),
  COALESCE(json_extract(b.schema_json, '$.defaultRetryPolicy.attemptScoreCaps'), '[]')
FROM rv_item i LEFT JOIN rubric_baseline b ON b.id = i.baseline_id;

DROP TABLE rv_item;
DROP TABLE rv_code;
DROP TABLE rv_add;
DROP TABLE rv_new;
DROP TABLE rv_task;
DROP TABLE rv;
DROP TABLE rv_set;

ALTER TABLE task DROP COLUMN allow_late_join;
ALTER TABLE task_template DROP COLUMN allow_late_join;
