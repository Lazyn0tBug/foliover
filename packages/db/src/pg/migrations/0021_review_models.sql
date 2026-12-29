-- 2026-12-29：评审模型（规则见 DOC-02 §4.3、§8.1，结构见 DOC-06 §3.13）。
-- 评审模型规定评审怎样进行，与评分模型分开、可以自由组合；只停用不删除，编码由系统写入。
-- 预设验收评审模型、文档评审模型、建议性评审模型三个（业务模型附录 A）；评审选用评审模型另行实施。
CREATE TABLE IF NOT EXISTS review_model (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code              VARCHAR(32) NOT NULL UNIQUE,
    name              VARCHAR(64) NOT NULL,
    nature            VARCHAR(16) NOT NULL CHECK (nature IN ('DECISIVE', 'ADVISORY')),
    review_mode       VARCHAR(16) NOT NULL CHECK (review_mode IN ('EXPERT_GROUP', 'FORMAL_MEETING')),
    required_experts  SMALLINT CHECK (required_experts IS NULL OR required_experts >= 1),
    max_rounds        SMALLINT NOT NULL CHECK (max_rounds >= 1),
    score_caps_json   JSONB NOT NULL DEFAULT '[]'::jsonb,
    allow_revoke      BOOLEAN NOT NULL DEFAULT TRUE,
    confirm_basis     VARCHAR(16) NOT NULL CHECK (confirm_basis IN ('SIGNED_MATERIAL', 'SCORE_RESULT')),
    description       TEXT,
    is_active         BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order        SMALLINT NOT NULL DEFAULT 1,
    updated_by        UUID REFERENCES sys_user(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (nature = 'DECISIVE' OR max_rounds = 1)
);

INSERT INTO review_model (id, code, name, nature, review_mode, max_rounds, score_caps_json, allow_revoke, confirm_basis, description, sort_order) VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01', 'ACCEPTANCE_REVIEW', '验收评审模型', 'DECISIVE', 'FORMAL_MEETING', 2, '[null,80]'::jsonb, FALSE, 'SIGNED_MATERIAL',
   '默认用于立项评审、初验评审、终验评审：最多两次，第二次最高 80 分，不能撤回，凭签字材料确认。', 1),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02', 'DOCUMENT_REVIEW', '文档评审模型', 'DECISIVE', 'EXPERT_GROUP', 3, '[null,85,85]'::jsonb, TRUE, 'SCORE_RESULT',
   '默认用于系统设计评审：最多三次，第二、三次最高 85 分，能撤回，按评分结果确认。', 2),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03', 'ADVISORY_REVIEW', '建议性评审模型', 'ADVISORY', 'FORMAL_MEETING', 1, '[]'::jsonb, TRUE, 'SCORE_RESULT',
   '默认用于立项技术评审、立项业务评审：一次，只记建议与意见，不判定通过与否。', 3)
ON CONFLICT (id) DO NOTHING;
