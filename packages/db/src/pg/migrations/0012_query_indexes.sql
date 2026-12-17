-- 2026-12-17：补两个按外键查询的普通索引（非业务变更）。
-- 1. review_execution(activity_id, …)：评审项的执行节点按评审项取（任务列表、评审详情一次取多个评审项）。
--    原有 activity_id 上的三个部分唯一索引只覆盖未废止或进行中的节点，按评审项取全部节点时用不上，只能全表扫描。
--    列顺序与查询的排序一致（sequence_no、depth、created_at），取回后不必再排序。
-- 2. review(rubric_id)：评分模型目录统计每个版本被几次评审使用、由哪次评审所有。

CREATE INDEX IF NOT EXISTS idx_exec_activity
    ON review_execution (activity_id, sequence_no, depth, created_at);
CREATE INDEX IF NOT EXISTS idx_review_rubric ON review (rubric_id);
