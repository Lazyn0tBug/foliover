import type { DbClient } from '../../../../db/src/sqlite/connection.ts';
import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import { parseJsonColumn } from '../json-column.ts';
import type {
  SystemConfigRepository,
  ConfigItemRecord,
  DictItemRecord,
} from '../../../../domain/src/ports/system-config.ts';

/** 系统参数与数据字典的 SQLite 实现，由 sqlite-repositories.ts 组装。 */
export function createSystemConfigRepositories(db: DbClient): {
  systemConfig: SystemConfigRepository;
} {
  const systemConfig: SystemConfigRepository = {
    async getConfigValue<T>(key: string, fallback: T): Promise<T> {
      const row = db
        .prepare(`SELECT config_value FROM sys_config WHERE config_key = ?`)
        .get(key) as { config_value: string } | undefined;
      if (!row) return fallback;
      return parseJsonColumn<T>('config_value', row.config_value, fallback);
    },

    async listConfigs() {
      const rows = db
        .prepare(
          `SELECT config_key, config_value, description, updated_at FROM sys_config ORDER BY config_key ASC`,
        )
        .all() as Array<Record<string, any>>;
      return rows.map((r): ConfigItemRecord => ({
        configKey: r.config_key,
        value: parseJsonColumn('config_value', r.config_value, r.config_value),
        description: r.description ?? null,
        updatedAt: sqliteTimeToIso(r.updated_at),
      }));
    },

    async upsertConfig(configKey, value, actorId) {
      db.prepare(
        `INSERT INTO sys_config (config_key, config_value, updated_by, updated_at)
         VALUES (?, ?, ?, datetime('now'))
         ON CONFLICT (config_key) DO UPDATE SET
           config_value = excluded.config_value,
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`,
      ).run(configKey, JSON.stringify(value), actorId);
    },

    async listDicts(dictType, includeInactive) {
      const rows = db
        .prepare(
          `SELECT id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active
           FROM sys_dict
           WHERE dict_type = ? ${includeInactive ? '' : 'AND is_active = 1'}
           ORDER BY sort_order ASC, dict_code ASC`,
        )
        .all(dictType) as Array<Record<string, any>>;
      return rows.map((r): DictItemRecord => ({
        id: r.id,
        dictType: r.dict_type,
        code: r.dict_code,
        label: r.dict_label,
        sortOrder: Number(r.sort_order),
        extra: parseJsonColumn<Record<string, unknown>>('extra_json', r.extra_json, {}),
        isActive: Boolean(r.is_active),
      }));
    },

    async upsertDict(input) {
      db.prepare(
        `INSERT INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (dict_type, dict_code) DO UPDATE SET
           dict_label = excluded.dict_label,
           sort_order = excluded.sort_order,
           extra_json = excluded.extra_json,
           is_active = excluded.is_active`,
      ).run(
        input.id,
        input.dictType,
        input.dictCode,
        input.dictLabel,
        input.sortOrder,
        JSON.stringify(input.extra),
        input.isActive ? 1 : 0,
      );
    },
  };

  return { systemConfig };
}
