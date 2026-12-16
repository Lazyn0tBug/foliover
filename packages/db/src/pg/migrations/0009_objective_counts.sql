-- v7.2 第 5 步（P5.2）：客观数据改存个数。
-- 客观项录入两个个数：应完成（target_count，>= 1）与已完成（actual_count，>= 0，可超过应完成），
-- 或填「/」（not_applicable）表示本项不适用；已录完的行在保存时算出结果存入 result_*。
-- 只填了一个个数的行是录入页自动保存的半成品，result_* 为空，开评时按未录完处理。
-- 原型期该表没有真实数据（P5.1 未开放录入接口），迁移先清空再改结构。
-- 客观数据只由业务管理员录入，删除 0008 加的录入人列。

DELETE FROM review_execution_objective;

ALTER TABLE review_execution_objective DROP COLUMN IF EXISTS values_json;
ALTER TABLE review_execution_objective
    ADD COLUMN not_applicable BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN target_count INTEGER CHECK (target_count IS NULL OR target_count >= 1),
    ADD COLUMN actual_count INTEGER CHECK (actual_count IS NULL OR actual_count >= 0),
    ADD CONSTRAINT ck_objective_na_no_counts
        CHECK (NOT not_applicable OR (target_count IS NULL AND actual_count IS NULL));

ALTER TABLE review DROP COLUMN IF EXISTS data_entry_user_ids_json;
