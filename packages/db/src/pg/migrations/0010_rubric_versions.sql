-- v7.3（P5.3）：评分模型只有内容、版本号与是否完成；修改、锁定与确认都是评审的行为。
-- 1. rubric 去掉状态与发布列，版本号改为整数（同一编码下按创建顺序重新编号为 1、2、3…），
--    增加 completed_at：为空即编辑中，所属评审开评时写入，之后内容不再改变。
--    旧库里的评分模型（含草稿）一律视为已完成。
-- 2. review 增加评分模型的修改与确认列：rubric_owned（所选版本由本评审导入或修改产生）、
--    确认人、确认时间与确认时的内容修订号。
-- 3. review_kind 的默认评分体系改为指向评分模型编码，新建评审时取最新的完成版本。

ALTER TABLE rubric ADD COLUMN completed_at TIMESTAMPTZ;
UPDATE rubric SET completed_at = COALESCE(published_at, updated_at);

ALTER TABLE rubric ADD COLUMN version_no INTEGER;
UPDATE rubric r
   SET version_no = v.n
  FROM (
        SELECT id, ROW_NUMBER() OVER (PARTITION BY code ORDER BY created_at, id) AS n
          FROM rubric
       ) v
 WHERE v.id = r.id;

ALTER TABLE rubric DROP CONSTRAINT IF EXISTS rubric_code_version_key;
DROP INDEX IF EXISTS uq_rubric_code_version;
DROP INDEX IF EXISTS idx_rubric_status;
ALTER TABLE rubric DROP COLUMN version;
ALTER TABLE rubric RENAME COLUMN version_no TO version;
ALTER TABLE rubric ALTER COLUMN version SET NOT NULL;
ALTER TABLE rubric ALTER COLUMN version SET DEFAULT 1;
ALTER TABLE rubric ADD CONSTRAINT ck_rubric_version CHECK (version >= 1);
ALTER TABLE rubric ADD CONSTRAINT uq_rubric_code_version UNIQUE (code, version);
ALTER TABLE rubric DROP COLUMN status;
ALTER TABLE rubric DROP COLUMN published_by;
ALTER TABLE rubric DROP COLUMN published_at;
CREATE INDEX IF NOT EXISTS idx_rubric_code ON rubric (code, version DESC);

ALTER TABLE review
    ADD COLUMN rubric_owned BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN rubric_confirmed_by UUID REFERENCES sys_user(id),
    ADD COLUMN rubric_confirmed_at TIMESTAMPTZ,
    ADD COLUMN rubric_confirmed_revision INTEGER;

ALTER TABLE review_kind ADD COLUMN default_rubric_code VARCHAR(64);
UPDATE review_kind k
   SET default_rubric_code = r.code
  FROM rubric r
 WHERE r.id = k.default_rubric_id;
ALTER TABLE review_kind DROP COLUMN default_rubric_id;
