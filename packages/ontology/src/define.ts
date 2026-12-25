/**
 * 写本体模型时共用的简写：属性类型、属性定义、事实上下文与前提条件、实现位置。
 */
import type {
  CodeRef,
  ImplStatus,
  Maintainers,
  PreconditionDef,
  PropertyDef,
  PropertyType,
} from './kernel.ts';

export const str: PropertyType = { kind: 'string' };
export const int: PropertyType = { kind: 'integer' };
export const num: PropertyType = { kind: 'number' };
export const bool: PropertyType = { kind: 'boolean' };
export const time: PropertyType = { kind: 'datetime' };
export const ref = (object: string): PropertyType => ({ kind: 'ref', object });
export const oneOf = (...values: string[]): PropertyType => ({ kind: 'enum', values });
export const listOf = (of: PropertyType): PropertyType => ({ kind: 'list', of });
export const shape = (desc: string): PropertyType => ({ kind: 'json', shape: desc });

/** 属性定义：含义、类型、是否必填、由谁维护、说明 */
export function p(
  label: string,
  type: PropertyType,
  required: boolean,
  maintainedBy: Maintainers,
  note?: string,
): PropertyDef {
  return note
    ? { label, type, required, maintainedBy, note }
    : { label, type, required, maintainedBy };
}

/**
 * 动作的事实上下文：用例层在执行前逐条读出前提条件是否满足，键是前提条件的 id。
 * 前提条件需要数据推算时，动作另写自己的上下文类型。
 */
export type Facts = Readonly<Record<string, boolean>>;

const factCheck =
  (level: 'BLOCK' | 'WARN') =>
  (id: string, label: string, implStatus: ImplStatus): PreconditionDef<Facts> => ({
    id,
    level,
    label,
    implStatus,
    holds: (c) => c[id] === true,
  });

/** 拦截：不满足不能执行 */
export const block = factCheck('BLOCK');
/** 提示：不满足照样执行，界面上标出 */
export const warn = factCheck('WARN');

/** 代码里实现某条逻辑或某个动作的位置 */
export const at = (file: string, exportName: string): CodeRef => ({ file, exportName });
