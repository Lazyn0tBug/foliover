/**
 * 两种数据库共用的列清单（列名在 PostgreSQL 与 SQLite 里一致）。
 * PostgreSQL 用 q(columns) 生成带引号的列名，SQLite 用 columns.join(', ') 拼进语句（列名是常量，不来自输入）。
 *
 * 执行节点概要：review_execution 除 rubric_snapshot_json、sop_snapshot、materials_snapshot_json 以外的列。
 * 三份快照是开评时整份复制的评分模型、SOP 与材料，单份可达十几 KB；
 * 只看状态、轮次与分数的列表不读它们。review_execution 增加列时，这里也要补上。
 */
export const EXECUTION_SUMMARY_COLUMNS = [
  'id',
  'review_item_id',
  'parent_execution_id',
  'depth',
  'sequence_no',
  'lifecycle_status',
  'outcome',
  'is_revoked',
  'revoke_reason',
  'revoked_by',
  'revoked_at',
  'rubric_baseline_id',
  'score_cap',
  'submitted_expert_count',
  'total_score',
  'final_score',
  'is_capped',
  'overall_score_json',
  'summary_comment',
  'completed_by',
  'completed_at',
  'confirm_basis',
  'confirm_material_refs_json',
  'confirm_note',
  'confirmed_by',
  'confirmed_at',
  'created_by',
  'created_at',
  'updated_at',
] as const;

/** 看板分析的历史条目只要这几列；输入快照与输出全文只在打开某一次分析时读。 */
export const DASHBOARD_ANALYSIS_HEAD_COLUMNS = ['id', 'model_name', 'created_at'] as const;
