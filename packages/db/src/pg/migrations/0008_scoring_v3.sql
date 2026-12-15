-- v7 第 5 步（P5.1）：评分体系 3.0。
-- 专家评分只存提交后的整份评分 JSON（不设草稿、不设单个专家退回）；
-- 执行节点出分时一次写入总体评分；客观数据由录入人按执行节点录入。
-- 评分体系 3.0 不兼容 2.0：本迁移只改表结构，不转换存量评分数据，
-- 原型期数据按种子重建（rubric.schema_json 与执行节点快照需为 3.0）。

DROP TABLE IF EXISTS review_submission_item;
DROP TABLE IF EXISTS review_submission;

CREATE TABLE review_submission (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    execution_id            UUID NOT NULL REFERENCES review_execution(id) ON DELETE RESTRICT,
    expert_id               UUID NOT NULL REFERENCES sys_user(id),
    score_json              JSONB NOT NULL,
    overall_comment         TEXT NOT NULL DEFAULT '',
    submitted_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (execution_id, expert_id)
);

ALTER TABLE review_execution RENAME COLUMN avg_score TO total_score;
ALTER TABLE review_execution RENAME COLUMN result_summary_json TO overall_score_json;

CREATE TABLE IF NOT EXISTS review_execution_objective (
    execution_id            UUID NOT NULL REFERENCES review_execution(id) ON DELETE CASCADE,
    item_id                 VARCHAR(64) NOT NULL,
    values_json             JSONB NOT NULL,
    result_score            NUMERIC(6, 2),
    result_passed           BOOLEAN,
    comment                 TEXT NOT NULL DEFAULT '',
    entered_by              UUID NOT NULL REFERENCES sys_user(id),
    entered_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (execution_id, item_id)
);

ALTER TABLE review ADD COLUMN IF NOT EXISTS data_entry_user_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb;
