import type { Sql } from 'postgres';
import { readJsonbColumn } from '../json-column.ts';
import { toIsoStringRequired } from '../../../../db/src/pg/converters.ts';
import type {
  SystemConfigRepository,
  ConfigItemRecord,
  DictItemRecord,
} from '../../../../domain/src/ports/system-config.ts';

/** 系统参数与数据字典的 PostgreSQL 实现，由 pg-repositories.ts 组装。 */
export function createSystemConfigRepositories(q: Sql): { systemConfig: SystemConfigRepository } {
  const systemConfig: SystemConfigRepository = {
    async getConfigValue<T>(key: string, fallback: T): Promise<T> {
      const rows = await q<
        { config_value: unknown }[]
      >`SELECT config_value FROM sys_config WHERE config_key = ${key}`;
      if (!rows[0]) return fallback;
      return readJsonbColumn<T>(rows[0].config_value, fallback);
    },

    async listConfigs(): Promise<ConfigItemRecord[]> {
      const rows = await q<Record<string, any>[]>`SELECT * FROM sys_config ORDER BY config_key ASC`;
      return rows.map((r) => ({
        configKey: r.config_key,
        value: readJsonbColumn(r.config_value, null),
        description: r.description ?? null,
        updatedAt: toIsoStringRequired(r.updated_at),
      }));
    },

    async upsertConfig(configKey, value, actorId) {
      await q`
        INSERT INTO sys_config (config_key, config_value, updated_by, updated_at)
        VALUES (${configKey}, ${q.json(value as any)}, ${actorId}, NOW())
        ON CONFLICT (config_key) DO UPDATE SET
          config_value = EXCLUDED.config_value,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
      `;
    },

    async listDicts(dictType, includeInactive): Promise<DictItemRecord[]> {
      const rows = includeInactive
        ? await q<Record<string, any>[]>`
            SELECT id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active
            FROM sys_dict
            WHERE dict_type = ${dictType}
            ORDER BY sort_order ASC, dict_code ASC
          `
        : await q<Record<string, any>[]>`
            SELECT id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active
            FROM sys_dict
            WHERE dict_type = ${dictType} AND is_active = true
            ORDER BY sort_order ASC, dict_code ASC
          `;
      return rows.map((r) => ({
        id: r.id,
        dictType: r.dict_type,
        code: r.dict_code,
        label: r.dict_label,
        sortOrder: Number(r.sort_order),
        extra: readJsonbColumn<Record<string, unknown>>(r.extra_json, {}),
        isActive: Boolean(r.is_active),
      }));
    },

    async upsertDict(input) {
      await q`
        INSERT INTO sys_dict (id, dict_type, dict_code, dict_label, sort_order, extra_json, is_active)
        VALUES (${input.id}, ${input.dictType}, ${input.dictCode}, ${input.dictLabel}, ${input.sortOrder}, ${q.json(input.extra as any)}, ${input.isActive})
        ON CONFLICT (dict_type, dict_code) DO UPDATE SET
          dict_label = EXCLUDED.dict_label,
          sort_order = EXCLUDED.sort_order,
          extra_json = EXCLUDED.extra_json,
          is_active = EXCLUDED.is_active
      `;
    },
  };

  return { systemConfig };
}
