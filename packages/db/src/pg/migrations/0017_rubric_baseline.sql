-- 2026-12-18：评分模型以基线代替版本号（规则见 DOC-00 §3.2 第 8 点与 §9，结构与迁移规则见 DOC-04 §3.9）。
-- 原 rubric 表一行一个版本；改为 rubric 一行一个评分模型，内容存在 rubric_baseline（初始基线与评审基线）。
-- 做法：把原 rubric 表改名为 rubric_baseline，每个版本成为一份基线、ID 不变，评审项与执行节点的外键随之指向基线；
-- 再补上基线的新列、按规则填好后删去版本相关的列。SQLite 迁移 0005 按同一套规则做。

-- 1. 原版本表改名；外键按表本身而不是表名记录，评审、评审项与执行节点的引用随之指向基线
ALTER TABLE rubric RENAME TO rubric_baseline;
ALTER TABLE rubric_baseline RENAME CONSTRAINT rubric_pkey TO rubric_baseline_pkey;
ALTER TABLE rubric_baseline DROP CONSTRAINT IF EXISTS uq_rubric_code_version;
ALTER TABLE rubric_baseline DROP CONSTRAINT IF EXISTS ck_rubric_version;
DROP INDEX IF EXISTS idx_rubric_code;
DROP INDEX IF EXISTS idx_review_rubric;
ALTER TABLE review_activity_spec RENAME COLUMN rubric_id TO rubric_baseline_id;
ALTER TABLE review_execution RENAME COLUMN rubric_id TO rubric_baseline_id;

-- 2. 评分模型：一个编码一行；bound_review_id 为在评审里导入、该评审开评前绑定的评审
CREATE TABLE rubric (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code                    VARCHAR(64) NOT NULL UNIQUE,
    name                    VARCHAR(128) NOT NULL,
    bound_review_id         UUID REFERENCES review(id) ON DELETE SET NULL,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. 基线的新列（填好后再加非空与外键约束）
ALTER TABLE rubric_baseline
    ADD COLUMN rubric_id UUID,
    ADD COLUMN kind VARCHAR(16),
    ADD COLUMN review_id UUID,
    ADD COLUMN frozen_at TIMESTAMPTZ,
    ADD COLUMN revision INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN confirmed_by UUID REFERENCES sys_user(id),
    ADD COLUMN confirmed_at TIMESTAMPTZ,
    ADD COLUMN confirmed_revision INTEGER,
    ADD COLUMN copied_from_baseline_id UUID REFERENCES rubric_baseline(id) ON DELETE SET NULL;

-- 4. 每个评审用到的版本。同一版本被多个评审共用时，产生它的评审（rubric_owned）、
--    没有则最早建立的评审沿用原 ID，其余评审各得一个新 ID（复制一份）。
CREATE TEMP TABLE mig_use ON COMMIT DROP AS
SELECT x.*, CASE WHEN x.rn = 1 THEN x.version_id ELSE gen_random_uuid() END AS baseline_id
  FROM (
    SELECT v.id AS review_id, v.rubric_id AS version_id, v.status, v.rubric_owned,
           v.rubric_confirmed_by, v.rubric_confirmed_at,
           ROW_NUMBER() OVER (PARTITION BY v.rubric_id ORDER BY v.rubric_owned DESC, v.created_at, v.id) AS rn
      FROM review v
     WHERE v.rubric_id IS NOT NULL
  ) x;

-- 没有被评审使用的版本，按编码从新到旧排序：最新的一个作该编码的初始基线，其余各自成为一个新的评分模型
CREATE TEMP TABLE mig_unused ON COMMIT DROP AS
SELECT b.id AS version_id, b.code, b.version,
       ROW_NUMBER() OVER (PARTITION BY b.code ORDER BY b.version DESC) AS rn
  FROM rubric_baseline b
 WHERE NOT EXISTS (SELECT 1 FROM mig_use u WHERE u.version_id = b.id);

-- 5. 评分模型：每个编码一个，再加上多余的未用版本各一个
CREATE TEMP TABLE mig_model ON COMMIT DROP AS
SELECT c.code::text AS code, gen_random_uuid() AS model_id, NULL::uuid AS source_version_id
  FROM (SELECT DISTINCT code FROM rubric_baseline) c
UNION ALL
SELECT left(n.code || '-v' || n.version, 64), gen_random_uuid(), n.version_id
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
SELECT m.model_id, m.code, left(b.name || '（原 v' || b.version || '）', 128), b.created_by, b.created_at, b.updated_at
  FROM mig_model m
  JOIN rubric_baseline b ON b.id = m.source_version_id;

-- 6. 评审基线。复制给其他评审的先插入（内容相同，记下来源），再把沿用原 ID 的改成评审基线。
--    已开评的评审写入冻结时间（取原完成时间），确认沿用评审上的确认。
INSERT INTO rubric_baseline (
    id, code, name, version, completed_at, source_type, source_meta_json, schema_json, sop_markdown,
    created_by, created_at, updated_at,
    rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
    copied_from_baseline_id
)
SELECT u.baseline_id, b.code, b.name, b.version, b.completed_at, b.source_type, b.source_meta_json,
       b.schema_json, b.sop_markdown, b.created_by, b.created_at, b.updated_at,
       m.model_id, 'REVIEW', u.review_id,
       CASE WHEN u.status <> 'PLANNING' THEN COALESCE(b.completed_at, NOW()) END,
       1, u.rubric_confirmed_by, u.rubric_confirmed_at,
       CASE WHEN u.rubric_confirmed_at IS NOT NULL THEN 1 END,
       b.id
  FROM mig_use u
  JOIN rubric_baseline b ON b.id = u.version_id
  JOIN mig_model m ON m.code = b.code AND m.source_version_id IS NULL
 WHERE u.rn > 1;

UPDATE rubric_baseline b
   SET rubric_id = m.model_id,
       kind = 'REVIEW',
       review_id = u.review_id,
       frozen_at = CASE WHEN u.status <> 'PLANNING' THEN COALESCE(b.completed_at, NOW()) END,
       confirmed_by = u.rubric_confirmed_by,
       confirmed_at = u.rubric_confirmed_at,
       confirmed_revision = CASE WHEN u.rubric_confirmed_at IS NOT NULL THEN 1 END
  FROM mig_use u, mig_model m
 WHERE u.rn = 1 AND b.id = u.version_id AND m.code = b.code AND m.source_version_id IS NULL;

-- 7. 初始基线：未用版本（沿用原 ID）；原为完成的视为已确认（确认人取创建人，时间取完成时间）
UPDATE rubric_baseline b
   SET rubric_id = COALESCE(x.model_id, m.model_id),
       kind = 'INITIAL',
       confirmed_by = CASE WHEN b.completed_at IS NOT NULL THEN b.created_by END,
       confirmed_at = b.completed_at,
       confirmed_revision = CASE WHEN b.completed_at IS NOT NULL THEN 1 END
  FROM mig_unused n
  JOIN mig_model m ON m.code = n.code AND m.source_version_id IS NULL
  LEFT JOIN mig_model x ON x.source_version_id = n.version_id
 WHERE b.id = n.version_id;

-- 编码下所有版本都被评审使用：复制最新版本作初始基线，确认状态随该版本沿用原 ID 的评审
INSERT INTO rubric_baseline (
    id, code, name, version, completed_at, source_type, source_meta_json, schema_json, sop_markdown,
    created_by, created_at, updated_at,
    rubric_id, kind, review_id, frozen_at, revision, confirmed_by, confirmed_at, confirmed_revision,
    copied_from_baseline_id
)
SELECT gen_random_uuid(), b.code, b.name, b.version, b.completed_at, b.source_type, b.source_meta_json,
       b.schema_json, b.sop_markdown, b.created_by, b.created_at, b.updated_at,
       m.model_id, 'INITIAL', NULL, NULL, 1,
       CASE WHEN COALESCE(u.rubric_confirmed_at, b.completed_at) IS NOT NULL
            THEN COALESCE(u.rubric_confirmed_by, b.created_by) END,
       COALESCE(u.rubric_confirmed_at, b.completed_at),
       CASE WHEN COALESCE(u.rubric_confirmed_at, b.completed_at) IS NOT NULL THEN 1 END,
       b.id
  FROM mig_model m
  JOIN rubric_baseline b
    ON b.code = m.code
   AND b.id IN (SELECT version_id FROM mig_use)
   AND b.version = (SELECT MAX(b2.version) FROM rubric_baseline b2
                     WHERE b2.code = m.code AND b2.id IN (SELECT version_id FROM mig_use))
  LEFT JOIN mig_use u ON u.version_id = b.id AND u.rn = 1
 WHERE m.source_version_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM mig_unused n WHERE n.code = m.code);

-- 8. 复制给其他评审的，把这些评审的评审项与执行节点引用改指各自的那份（内容相同，快照不动）
UPDATE review_activity_spec s
   SET rubric_baseline_id = u.baseline_id
  FROM mig_use u
  JOIN activity a ON a.review_id = u.review_id
 WHERE a.id = s.activity_id AND s.rubric_baseline_id = u.version_id AND u.rn > 1;
UPDATE review_execution e
   SET rubric_baseline_id = u.baseline_id
  FROM mig_use u
  JOIN activity a ON a.review_id = u.review_id
 WHERE a.id = e.activity_id AND e.rubric_baseline_id = u.version_id AND u.rn > 1;

-- 9. 筹备中的评审若所用版本由本评审导入建立（第 1 版、未完成、rubric_owned），评分模型绑定该评审
UPDATE rubric r
   SET bound_review_id = u.review_id
  FROM mig_use u
  JOIN rubric_baseline b ON b.id = u.version_id
  JOIN mig_model m ON m.code = b.code AND m.source_version_id IS NULL
 WHERE m.model_id = r.id AND u.status = 'PLANNING' AND u.rubric_owned
   AND b.version = 1 AND b.completed_at IS NULL;

-- 10. 去掉版本相关的列，补上约束与索引
ALTER TABLE rubric_baseline
    DROP COLUMN code,
    DROP COLUMN name,
    DROP COLUMN version,
    DROP COLUMN completed_at,
    ALTER COLUMN rubric_id SET NOT NULL,
    ALTER COLUMN kind SET NOT NULL,
    ADD CONSTRAINT fk_baseline_rubric FOREIGN KEY (rubric_id) REFERENCES rubric(id) ON DELETE CASCADE,
    ADD CONSTRAINT fk_baseline_review FOREIGN KEY (review_id) REFERENCES review(id) ON DELETE CASCADE,
    ADD CONSTRAINT ck_baseline_kind CHECK (kind IN ('INITIAL', 'REVIEW')),
    ADD CONSTRAINT ck_baseline_revision CHECK (revision >= 1),
    ADD CONSTRAINT ck_baseline_scope CHECK (
        (kind = 'INITIAL' AND review_id IS NULL AND frozen_at IS NULL)
        OR (kind = 'REVIEW' AND review_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_baseline_initial ON rubric_baseline (rubric_id) WHERE kind = 'INITIAL';
CREATE UNIQUE INDEX IF NOT EXISTS uq_baseline_review ON rubric_baseline (review_id) WHERE kind = 'REVIEW';
CREATE INDEX IF NOT EXISTS idx_baseline_rubric ON rubric_baseline (rubric_id, kind);
CREATE INDEX IF NOT EXISTS idx_rubric_bound_review ON rubric (bound_review_id) WHERE bound_review_id IS NOT NULL;

-- 11. 评审去掉评分模型的版本、确认与修改锁列（基线按 rubric_baseline.review_id 查）
ALTER TABLE review
    DROP COLUMN rubric_id,
    DROP COLUMN rubric_owned,
    DROP COLUMN rubric_confirmed_by,
    DROP COLUMN rubric_confirmed_at,
    DROP COLUMN rubric_lock_user_id,
    DROP COLUMN rubric_lock_expires_at;
