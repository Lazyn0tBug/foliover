import { DomainError } from './errors.ts';

/**
 * 受控 JSON 扩展载荷（Schema-on-Write，DOC-06 §3.29）：
 * 用于承载高频变化的差异化配置与属性，仅整份存取、不写数据库方言 JSON 查询；
 * 写入前由本模块与契约层 Zod 强校验，拒绝无结构垃圾字段。
 */

export type JsonScalar = string | number | boolean | null;
export type JsonValue = JsonScalar | string[];

/** 任务与任务模板的种类专属扩展配置 */
export interface TaskConfig {
  /** 办理/登记时是否要求至少附带 1 份依据资料 */
  requireMaterial?: boolean;
  /** 线下事务或检查的自定义结构化字段声明 */
  customFields?: Array<{
    key: string;
    label: string;
    required?: boolean;
  }>;
  /** 其他受控键值对扩展（仅允许标量或字符串列表） */
  extra?: Record<string, JsonValue>;
}

/** 任务项结论的结构化业务明细（如收入稽核合同/回款指标、立项批复文号等） */
export type ConclusionDetail = Record<string, JsonValue>;

/** 能力与成果资产的扩展属性（如专利发明人、Agent 契约地址、代码仓链接等） */
export type AssetMetadata = Record<string, JsonValue>;

const MAX_KEYS = 30;
const MAX_KEY_LEN = 40;
const MAX_STR_LEN = 500;
const MAX_ARR_LEN = 20;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 校验并规整受控键值映射（最多 30 项，值仅限标量或短字符串数组） */
export function normalizeJsonRecord(raw: unknown, label = '扩展属性'): Record<string, JsonValue> {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) {
    throw new DomainError('VALIDATION_ERROR', `${label}必须为键值对象`);
  }
  const entries = Object.entries(raw);
  if (entries.length > MAX_KEYS) {
    throw new DomainError('VALIDATION_ERROR', `${label}最多包含 ${MAX_KEYS} 项`);
  }
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of entries) {
    const key = k.trim();
    if (!key || key.length > MAX_KEY_LEN) {
      throw new DomainError('VALIDATION_ERROR', `${label}的键名长度须在 1~${MAX_KEY_LEN} 字以内`);
    }
    if (v === null || typeof v === 'boolean') {
      out[key] = v;
    } else if (typeof v === 'number') {
      if (!Number.isFinite(v)) {
        throw new DomainError('VALIDATION_ERROR', `${label}.${key} 必须为有限数字`);
      }
      out[key] = v;
    } else if (typeof v === 'string') {
      if (v.length > MAX_STR_LEN) {
        throw new DomainError('VALIDATION_ERROR', `${label}.${key} 不能超过 ${MAX_STR_LEN} 字`);
      }
      out[key] = v;
    } else if (Array.isArray(v)) {
      if (v.length > MAX_ARR_LEN) {
        throw new DomainError('VALIDATION_ERROR', `${label}.${key} 最多包含 ${MAX_ARR_LEN} 项`);
      }
      const arr: string[] = [];
      for (const item of v) {
        if (typeof item !== 'string' || item.length > MAX_STR_LEN) {
          throw new DomainError('VALIDATION_ERROR', `${label}.${key} 的数组元素须为短字符串`);
        }
        arr.push(item);
      }
      out[key] = arr;
    } else {
      throw new DomainError('VALIDATION_ERROR', `${label}.${key} 取值类型不受支持`);
    }
  }
  return out;
}

/** 校验并规整任务/任务模板扩展配置 */
export function normalizeTaskConfig(raw: unknown): TaskConfig {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) {
    throw new DomainError('VALIDATION_ERROR', '任务扩展配置必须为对象');
  }
  const out: TaskConfig = {};
  if (raw.requireMaterial !== undefined) {
    if (typeof raw.requireMaterial !== 'boolean') {
      throw new DomainError('VALIDATION_ERROR', '任务扩展配置 requireMaterial 必须为布尔值');
    }
    out.requireMaterial = raw.requireMaterial;
  }
  if (raw.customFields !== undefined) {
    if (!Array.isArray(raw.customFields) || raw.customFields.length > MAX_ARR_LEN) {
      throw new DomainError('VALIDATION_ERROR', `自定义字段列表最多包含 ${MAX_ARR_LEN} 项`);
    }
    const seen = new Set<string>();
    out.customFields = raw.customFields.map((f, idx) => {
      if (!isPlainObject(f)) {
        throw new DomainError('VALIDATION_ERROR', `自定义字段第 ${idx + 1} 项格式无效`);
      }
      const key = String(f.key ?? '').trim();
      const label = String(f.label ?? '').trim();
      if (!/^[a-zA-Z0-9_]{1,40}$/.test(key)) {
        throw new DomainError('VALIDATION_ERROR', `自定义字段键名「${key}」须为字母、数字或下划线`);
      }
      if (seen.has(key)) {
        throw new DomainError('VALIDATION_ERROR', `自定义字段键名「${key}」重复`);
      }
      seen.add(key);
      if (!label || label.length > 40) {
        throw new DomainError('VALIDATION_ERROR', `自定义字段「${key}」名称须为 1~40 字`);
      }
      return {
        key,
        label,
        ...(typeof f.required === 'boolean' ? { required: f.required } : {}),
      };
    });
  }
  if (raw.extra !== undefined) {
    const extra = normalizeJsonRecord(raw.extra, '任务扩展配置 extra');
    if (Object.keys(extra).length > 0) out.extra = extra;
  }
  return out;
}
