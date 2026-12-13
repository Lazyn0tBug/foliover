-- 模型改成一份按優先順序的清單：1 是主模型，其餘依序備用。
-- 依舊的場景路由排出順序（評分體系編譯的主模型第 1、備用第 2，其餘依建立時間）；ai_agent_route 之後不再使用。
ALTER TABLE ai_model_config ADD COLUMN IF NOT EXISTS priority INTEGER NOT NULL DEFAULT 100;

WITH preferred AS (
    SELECT primary_model_id AS model_id, 0 AS rank FROM ai_agent_route WHERE agent_type = 'RUBRIC_COPILOT'
    UNION ALL
    SELECT fallback_model_id, 1 FROM ai_agent_route WHERE agent_type = 'RUBRIC_COPILOT'
    UNION ALL
    SELECT primary_model_id, 2 FROM ai_agent_route
    UNION ALL
    SELECT fallback_model_id, 3 FROM ai_agent_route
),
ranked AS (
    SELECT m.id,
           ROW_NUMBER() OVER (ORDER BY COALESCE(MIN(p.rank), 4), m.created_at) AS new_priority
    FROM ai_model_config m
    LEFT JOIN preferred p ON p.model_id = m.id
    GROUP BY m.id, m.created_at
)
UPDATE ai_model_config m
SET priority = ranked.new_priority
FROM ranked
WHERE ranked.id = m.id;
