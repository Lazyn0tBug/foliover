-- foliover:foreign-keys-off
-- 2026-12-18：评分模型以基线代替版本号（规则见 DOC-00 §3.2 第 8 点与 §9，结构与迁移规则见 DOC-04 §3.9）。
-- 原 rubric 表一行一个版本；改为 rubric 一行一个评分模型，内容存在 rubric_baseline（初始基线与评审基线）。
-- 做法：把原 rubric 表改名为 rubric_baseline，每个版本成为一份基线、ID 不变，评审项与执行节点的外键随之指向基线；
-- 再按「新建 → 复制 → 删除 → 改名」重建 rubric_baseline 与 review（SQLite 删不掉带外键的列）。
-- 重建期间关闭外键检查（文件第一行的标记由迁移程序处理），提交前用 PRAGMA foreign_key_check 检查全库。

-- 1. 原版本表改名；SQLite 同时改写 review、review_activity_spec、review_execution 里对它的外键
ALTER TABLE rubric RENAME TO rubric_baseline;
DROP INDEX IF EXISTS idx_rubric_code;
ALTER TABLE review_activity_spec RENAME COLUMN rubric_id TO rubric_baseline_id;
ALTER TABLE review_execution RENAME COLUMN rubric_id TO rubric_baseline_id;

-- 2. 评分模型：一个编码一行；bound_review_id 为在评审里导入、该评审开评前绑定的评审
CREATE TABLE rubric (
  id                    TEXT PRIMARY KEY,
  code                  TEXT NOT NULL UNIQUE,
  name                  TEXT NOT NULL,
  bound_review_id       TEXT REFERENCES review(id) ON DELETE SET NULL,
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3. 基线的最终结构（建好后替换改名来的旧表）
CREATE TABLE rubric_baseline_new (
  id                      TEXT PRIMARY KEY,
  rubric_id               TEXT NOT NULL REFERENCES rubric(id) ON DELETE CASCADE,
  kind                    TEXT NOT NULL CHECK (kind IN ('INITIAL', 'REVIEW')),
  review_id               TEXT REFERENCES review(id) ON DELETE CASCADE,
  frozen_at               TEXT,
  revision                INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  confirmed_by            TEXT REFERENCES sys_user(id),
  confirmed_at            TEXT,
  confirmed_revision      INTEGER,
  copied_from_baseline_id TEXT REFERENCES rubric_baseline(id) ON DELETE SET NULL,
  source_type             TEXT NOT NULL CHECK (source_type IN ('MANUAL', 'EXCEL_AI_COMPILED', 'CLONE')),
  source_meta_json        TEXT NOT NULL DEFAULT '{}',
  schema_json             TEXT NOT NULL,
  sop_markdown            TEXT NOT NULL DEFAULT '',
  created_by              TEXT NOT NULL REFERENCES sys_user(id),
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at              TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((kind = 'INITIAL' AND review_id IS NULL AND frozen_at IS NULL)
      OR (kind = 'REVIEW' AND review_id IS NOT NULL))
);

-- 4. 每个评审用到的版本。同一版本被多个评审共用时，产生它的评审（rubric_owned = 1）、
--    没有则最早建立的评审沿用原 ID，其余评审各得一个新 ID（复制一份）。
CREATE TEMP TABLE mig_use AS
SELECT v.id AS review_id, v.rubric_id AS version_id, v.status, v.rubric_owned,
       v.rubric_confirmed_by, v.rubric_confirmed_at,
       ROW_NUMBER() OVER (PARTITION BY v.rubric_id ORDER BY v.rubric_owned DESC, v.created_at, v.id) AS rn
  FROM review v
 WHERE v.rubric_id IS NOT NULL;
ALTER TABLE mig_use ADD COLUMN baseline_id TEXT;
UPDATE mig_use
   SET baseline_id = CASE WHEN rn = 1 THEN version_id ELSE
       lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) END;

-- 没有被评审使用的版本，按编码从新到旧排序：最新的一个作该编码的初始基线，其余各自成为一个新的评分模型
CREATE TEMP TABLE mig_unused AS
SELECT b.id AS version_id, b.code, b.version,
       ROW_NUMBER() OVER (PARTITION BY b.code ORDER BY b.version DESC) AS rn
  FROM rubric_baseline b
 WHERE NOT EXISTS (SELECT 1 FROM mig_use u WHERE u.version_id = b.id);

-- 5. 评分模型：每个编码一个，再加上多余的未用版本各一个
CREATE TEMP TABLE mig_model (code TEXT PRIMARY KEY, model_id TEXT NOT NULL, source_version_id TEXT);
INSERT INTO mig_model (code, model_id, source_version_id)
SELECT c.code,
       lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       NULL
  FROM (SELECT DISTINCT code FROM rubric_baseline) c;
INSERT INTO mig_model (code, model_id, source_version_id)
SELECT n.code || '-v' || n.version,
       lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       n.version_id
  FROM mig_unused n
 WHERE n.rn > 1;

INSERT INTO rubric (id, code, name, created_by, created_at, updated_at)
SELECT m.model_id, m.code,
       (SELECT b.name FROM rubric_baseline b WHERE b.code = m.code ORDER BY b.version DESC LIMIT 1),
       (SELECT b.created_by FROM rubric_baseline b WHERE b.code = m.code ORDER BY b.version LIMIT 1),
       (SELECT MIN(b.created_at) FROM rubric_baseline b WHERE b.code = m.code),
       (SELECT MAX(b.updated_at) FROM rubric_baseline b WHERE b.code = m.code)
  FROM mig_model m
 WHERE m.source_version_id IS NULL;
INSERT INTO rubric (id, code, name, created_by, created_at, updated_at)
SELECT m.model_id, m.code, b.name || '（原 v' || b.version || '）', b.created_by, b.created_at, b.updated_at
  FROM mig_model m
  JOIN rubric_baseline b ON b.id = m.source_version_id;

-- 6. 评审基线：沿用原 ID 的与复制的。已开评的评审写入冻结时间（取原完成时间），确认沿用评审上的确认
INSERT INTO rubric_baseline_new (
  id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
  copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown,
  created_by, created_at, updated_at
)
SELECT u.baseline_id, m.model_id, 'REVIEW', u.review_id,
       CASE WHEN u.status <> 'PLANNING' THEN COALESCE(b.completed_at, datetime('now')) END,
       1, u.rubric_confirmed_by, u.rubric_confirmed_at,
       CASE WHEN u.rubric_confirmed_at IS NOT NULL THEN 1 END,
       CASE WHEN u.rn > 1 THEN u.version_id END,
       b.source_type, b.source_meta_json, b.schema_json, b.sop_markdown,
       b.created_by, b.created_at, b.updated_at
  FROM mig_use u
  JOIN rubric_baseline b ON b.id = u.version_id
  JOIN mig_model m ON m.code = b.code;

-- 7. 初始基线：未用版本中最新的一个（沿用原 ID）；原为完成的视为已确认
INSERT INTO rubric_baseline_new (
  id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
  copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown,
  created_by, created_at, updated_at
)
SELECT b.id, COALESCE(x.model_id, m.model_id), 'INITIAL', NULL, NULL, 1,
       CASE WHEN b.completed_at IS NOT NULL THEN b.created_by END, b.completed_at,
       CASE WHEN b.completed_at IS NOT NULL THEN 1 END,
       NULL, b.source_type, b.source_meta_json, b.schema_json, b.sop_markdown,
       b.created_by, b.created_at, b.updated_at
  FROM mig_unused n
  JOIN rubric_baseline b ON b.id = n.version_id
  JOIN mig_model m ON m.code = b.code
  LEFT JOIN mig_model x ON x.source_version_id = b.id;

-- 编码下所有版本都被评审使用：复制最新版本作初始基线，确认状态随该版本沿用原 ID 的评审
INSERT INTO rubric_baseline_new (
  id, rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
  copied_from_baseline_id, source_type, source_meta_json, schema_json, sop_markdown,
  created_by, created_at, updated_at
)
SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' ||
       substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) ||
       substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
       m.model_id, 'INITIAL', NULL, NULL, 1,
       CASE WHEN COALESCE(u.rubric_confirmed_at, b.completed_at) IS NOT NULL
            THEN COALESCE(u.rubric_confirmed_by, b.created_by) END,
       COALESCE(u.rubric_confirmed_at, b.completed_at),
       CASE WHEN COALESCE(u.rubric_confirmed_at, b.completed_at) IS NOT NULL THEN 1 END,
       b.id, b.source_type, b.source_meta_json, b.schema_json, b.sop_markdown,
       b.created_by, b.created_at, b.updated_at
  FROM mig_model m
  JOIN rubric_baseline b
    ON b.code = m.code
   AND b.version = (SELECT MAX(b2.version) FROM rubric_baseline b2 WHERE b2.code = m.code)
  LEFT JOIN mig_use u ON u.version_id = b.id AND u.rn = 1
 WHERE m.source_version_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM mig_unused n WHERE n.code = m.code);

-- 8. 复制给其他评审的，把这些评审的评审项与执行节点引用改指各自的那份（内容相同，快照不动）
UPDATE review_activity_spec
   SET rubric_baseline_id = (
       SELECT u.baseline_id FROM mig_use u JOIN activity a ON a.review_id = u.review_id
        WHERE a.id = review_activity_spec.activity_id AND u.version_id = review_activity_spec.rubric_baseline_id)
 WHERE EXISTS (
       SELECT 1 FROM mig_use u JOIN activity a ON a.review_id = u.review_id
        WHERE a.id = review_activity_spec.activity_id AND u.version_id = review_activity_spec.rubric_baseline_id
          AND u.rn > 1);
UPDATE review_execution
   SET rubric_baseline_id = (
       SELECT u.baseline_id FROM mig_use u JOIN activity a ON a.review_id = u.review_id
        WHERE a.id = review_execution.activity_id AND u.version_id = review_execution.rubric_baseline_id)
 WHERE EXISTS (
       SELECT 1 FROM mig_use u JOIN activity a ON a.review_id = u.review_id
        WHERE a.id = review_execution.activity_id AND u.version_id = review_execution.rubric_baseline_id
          AND u.rn > 1);

-- 9. 筹备中的评审若所用版本由本评审导入建立（第 1 版、未完成、rubric_owned = 1），评分模型绑定该评审
UPDATE rubric
   SET bound_review_id = (
       SELECT u.review_id FROM mig_use u JOIN rubric_baseline b ON b.id = u.version_id
        WHERE b.code = rubric.code AND u.status = 'PLANNING' AND u.rubric_owned = 1
          AND b.version = 1 AND b.completed_at IS NULL
        LIMIT 1)
 WHERE id IN (SELECT model_id FROM mig_model WHERE source_version_id IS NULL);

-- 10. 换上新的基线表
DROP TABLE rubric_baseline;
ALTER TABLE rubric_baseline_new RENAME TO rubric_baseline;
CREATE UNIQUE INDEX IF NOT EXISTS uq_baseline_initial ON rubric_baseline (rubric_id) WHERE kind = 'INITIAL';
CREATE UNIQUE INDEX IF NOT EXISTS uq_baseline_review ON rubric_baseline (review_id) WHERE kind = 'REVIEW';
CREATE INDEX IF NOT EXISTS idx_baseline_rubric ON rubric_baseline (rubric_id, kind);

-- 11. 评审去掉评分模型的版本、确认与修改锁列（基线按 rubric_baseline.review_id 查）
CREATE TABLE review_new (
  id                    TEXT PRIMARY KEY,
  review_code           TEXT NOT NULL UNIQUE,
  title                 TEXT NOT NULL,
  kind_code             TEXT NOT NULL REFERENCES review_kind(kind_code),
  stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
  derived_from_review_id TEXT REFERENCES review(id) ON DELETE SET NULL,
  materials_json        TEXT NOT NULL DEFAULT '[]',
  status                TEXT NOT NULL DEFAULT 'PLANNING' CHECK (status IN ('PLANNING', 'IN_PROGRESS', 'CLOSED')),
  dispatch_params_json  TEXT,
  created_by            TEXT NOT NULL REFERENCES sys_user(id),
  created_at            TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO review_new (
  id, review_code, title, kind_code, stage_code, derived_from_review_id, materials_json, status,
  dispatch_params_json, created_by, created_at, updated_at
)
SELECT id, review_code, title, kind_code, stage_code, derived_from_review_id, materials_json, status,
       dispatch_params_json, created_by, created_at, updated_at
  FROM review;
DROP TABLE review;
ALTER TABLE review_new RENAME TO review;
CREATE INDEX IF NOT EXISTS idx_review_kind_status ON review (kind_code, status);
CREATE INDEX IF NOT EXISTS idx_rubric_bound_review ON rubric (bound_review_id) WHERE bound_review_id IS NOT NULL;

DROP TABLE mig_use;
DROP TABLE mig_unused;
DROP TABLE mig_model;
