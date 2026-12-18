import type { Sql } from 'postgres';
import { mapModelRow } from './row-mappers.ts';
import type { ModelConfigRepository } from '../../../../domain/src/ports/models.ts';

/** AI 模型端点配置的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createModelConfigRepositories(q: Sql): { models: ModelConfigRepository } {
  const models: ModelConfigRepository = {
    async listModels() {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM ai_model_config ORDER BY priority ASC, created_at ASC`;
      return rows.map(mapModelRow);
    },

    async findModelById(modelId) {
      const rows = await q<
        Record<string, any>[]
      >`SELECT * FROM ai_model_config WHERE id = ${modelId}`;
      return rows[0] ? mapModelRow(rows[0]) : undefined;
    },

    async createModel(input) {
      await q`
        INSERT INTO ai_model_config
          (id, display_name, provider_type, priority, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, is_active, created_by)
        VALUES (${input.id}, ${input.displayName}, 'OPENAI_COMPATIBLE', (SELECT COALESCE(MAX(priority), 0) + 1 FROM ai_model_config), ${input.baseUrl}, ${input.apiKeyEncrypted}, ${input.apiKeyMask}, ${input.modelName}, ${q.json(input.defaultParams as any)}, ${input.timeoutMs}, true, ${input.createdBy})
      `;
    },

    async updateModel(modelId, patch) {
      await q`
        UPDATE ai_model_config
        SET display_name = ${patch.displayName},
            base_url = ${patch.baseUrl},
            api_key_encrypted = ${patch.apiKeyEncrypted},
            api_key_mask = ${patch.apiKeyMask},
            model_name = ${patch.modelName},
            default_params_json = ${q.json(patch.defaultParams as any)},
            timeout_ms = ${patch.timeoutMs},
            is_active = ${patch.isActive},
            updated_by = ${patch.updatedBy},
            updated_at = NOW()
        WHERE id = ${modelId}
      `;
      if (patch.resetCallHealth) {
        await q`
          UPDATE ai_model_config
          SET last_call_ok_at = NULL, last_call_failed_at = NULL, last_call_error = NULL,
              consecutive_call_failures = 0
          WHERE id = ${modelId}
        `;
      }
    },

    async recordModelTestResult(modelId, status, latencyMs) {
      await q`
        UPDATE ai_model_config
        SET last_tested_at = NOW(), last_test_status = ${status}, last_test_latency_ms = ${latencyMs}, updated_at = NOW()
        WHERE id = ${modelId}
      `;
    },

    async recordModelCallOutcome(modelId, outcome) {
      // 不改 updated_at：那是配置的修改时间，调用结果不算修改配置
      if (outcome.ok) {
        await q`
          UPDATE ai_model_config
          SET last_call_ok_at = NOW(), consecutive_call_failures = 0
          WHERE id = ${modelId}
        `;
      } else {
        await q`
          UPDATE ai_model_config
          SET last_call_failed_at = NOW(), last_call_error = ${outcome.error.slice(0, 300)},
              consecutive_call_failures = consecutive_call_failures + 1
          WHERE id = ${modelId}
        `;
      }
    },

    async deleteModel(modelId) {
      await q`DELETE FROM ai_model_config WHERE id = ${modelId}`;
    },

    async reorderModels(orderedIds, actorId) {
      for (const [index, id] of orderedIds.entries()) {
        await q`
          UPDATE ai_model_config
          SET priority = ${index + 1}, updated_by = ${actorId}, updated_at = NOW()
          WHERE id = ${id}
        `;
      }
    },
  };

  return { models };
}
