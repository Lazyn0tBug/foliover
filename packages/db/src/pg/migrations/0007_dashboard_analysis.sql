-- v6 第 6 步：看板 AI 增强分析的存档。每次成功生成的分析保存一行（只追加），
-- 之后查看不必重新调用模型；data_fingerprint 记录生成时底层数据的指纹，用来提示数据已有变动。
CREATE TABLE IF NOT EXISTS dashboard_analysis (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_type              VARCHAR(16) NOT NULL CHECK (scope_type IN ('OVERVIEW', 'PROJECT')),
    scope_key               VARCHAR(255) NOT NULL,
    scope_json              JSONB NOT NULL,
    data_fingerprint        VARCHAR(64) NOT NULL,
    input_snapshot_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
    output_json             JSONB NOT NULL,
    model_name              VARCHAR(128) NOT NULL,
    trace_record_id         UUID REFERENCES agent_run_trace(id) ON DELETE SET NULL,
    created_by              UUID NOT NULL REFERENCES sys_user(id),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_dashboard_analysis_scope ON dashboard_analysis (scope_key, created_at DESC);
