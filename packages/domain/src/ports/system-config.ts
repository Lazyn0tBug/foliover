// 系统参数与数据字典的仓储接口。

export interface ConfigItemRecord {
  configKey: string;
  value: unknown;
  description?: string | null;
  updatedAt: string;
}

export interface DictItemRecord {
  id: string;
  dictType: string;
  code: string;
  label: string;
  sortOrder: number;
  extra: Record<string, unknown>;
  isActive: boolean;
}

/** 系统参数（sys_config）与数据字典（sys_dict）。 */
export interface SystemConfigRepository {
  getConfigValue<T>(key: string, fallback: T): Promise<T>;
  listConfigs(): Promise<ConfigItemRecord[]>;
  upsertConfig(configKey: string, value: unknown, actorId: string | null): Promise<void>;
  listDicts(dictType: string, includeInactive: boolean): Promise<DictItemRecord[]>;
  upsertDict(input: {
    id: string;
    dictType: string;
    dictCode: string;
    dictLabel: string;
    sortOrder: number;
    extra: Record<string, unknown>;
    isActive: boolean;
  }): Promise<void>;
}
