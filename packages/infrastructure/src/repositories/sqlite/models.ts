import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { mapModelRow } from './row-mappers.ts';
import type { ModelConfigRepository } from '../../../../domain/src/ports/models.ts';

/** AI 模型端点配置的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createModelConfigRepositories(db: DbClient): { models: ModelConfigRepository } {
  const models: ModelConfigRepository = {
    async listModels() {
      const rows = db
        .prepare(`SELECT * FROM ai_model_config ORDER BY priority ASC, created_at ASC`)
        .all() as Array<Record<string, any>>;
      return rows.map(mapModelRow);
    },

    async findModelById(modelId) {
      const row = db.prepare(`SELECT * FROM ai_model_config WHERE id = ?`).get(modelId) as
        | Record<string, any>
        | undefined;
      return row ? mapModelRow(row) : undefined;
    },

    async createModel(input) {
      db.prepare(
        `INSERT INTO ai_model_config
          (id, display_name, provider_type, priority, base_url, api_key_encrypted, api_key_mask, model_name, default_params_json, timeout_ms, is_active, created_by)
         VALUES (?, ?, 'OPENAI_COMPATIBLE', (SELECT COALESCE(MAX(priority), 0) + 1 FROM ai_model_config), ?, ?, ?, ?, ?, ?, 1, ?)`,
      ).run(
        input.id,
        input.displayName,
        input.baseUrl,
        input.apiKeyEncrypted,
        input.apiKeyMask,
        input.modelName,
        JSON.stringify(input.defaultParams),
        input.timeoutMs,
        input.createdBy,
      );
    },

    async updateModel(modelId, patch) {
      db.prepare(
        `UPDATE ai_model_config
         SET display_name = ?, base_url = ?, api_key_encrypted = ?, api_key_mask = ?, model_name = ?,
             default_params_json = ?, timeout_ms = ?, is_active = ?, updated_by = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(
        patch.displayName,
        patch.baseUrl,
        patch.apiKeyEncrypted,
        patch.apiKeyMask,
        patch.modelName,
        JSON.stringify(patch.defaultParams),
        patch.timeoutMs,
        patch.isActive ? 1 : 0,
        patch.updatedBy,
        modelId,
      );
      if (patch.resetCallHealth) {
        db.prepare(
          `UPDATE ai_model_config
           SET last_call_ok_at = NULL, last_call_failed_at = NULL, last_call_error = NULL,
               consecutive_call_failures = 0
           WHERE id = ?`,
        ).run(modelId);
      }
    },

    async recordModelTestResult(modelId, status, latencyMs) {
      db.prepare(
        `UPDATE ai_model_config
         SET last_tested_at = datetime('now'), last_test_status = ?, last_test_latency_ms = ?, updated_at = datetime('now')
         WHERE id = ?`,
      ).run(status, latencyMs, modelId);
    },

    async recordModelCallOutcome(modelId, outcome) {
      // 不改 updated_at：那是配置的修改时间，调用结果不算修改配置
      if (outcome.ok) {
        db.prepare(
          `UPDATE ai_model_config
           SET last_call_ok_at = datetime('now'), consecutive_call_failures = 0
           WHERE id = ?`,
        ).run(modelId);
      } else {
        db.prepare(
          `UPDATE ai_model_config
           SET last_call_failed_at = datetime('now'), last_call_error = ?,
               consecutive_call_failures = consecutive_call_failures + 1
           WHERE id = ?`,
        ).run(outcome.error.slice(0, 300), modelId);
      }
    },

    async deleteModel(modelId) {
      db.prepare(`DELETE FROM ai_model_config WHERE id = ?`).run(modelId);
    },

    async reorderModels(orderedIds, actorId) {
      const stmt = db.prepare(
        `UPDATE ai_model_config SET priority = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`,
      );
      orderedIds.forEach((id, index) => stmt.run(index + 1, actorId, id));
    },
  };

  return { models };
}
