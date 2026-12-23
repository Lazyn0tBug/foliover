/**
 * 写本体模型时共用的简写：属性类型、属性定义与「切片外」对象。
 */
import type { ImplStatus, Maintainer, ObjectDef, PropertyDef, PropertyType } from './kernel.ts';

export const str: PropertyType = { kind: 'string' };
export const int: PropertyType = { kind: 'integer' };
export const bool: PropertyType = { kind: 'boolean' };
export const time: PropertyType = { kind: 'datetime' };
export const ref = (object: string): PropertyType => ({ kind: 'ref', object });
export const oneOf = (...values: string[]): PropertyType => ({ kind: 'enum', values });
export const listOf = (of: PropertyType): PropertyType => ({ kind: 'list', of });

/** 属性定义：含义、类型、是否必填、由谁维护、说明 */
export function p(
  label: string,
  type: PropertyType,
  required: boolean,
  maintainedBy: Maintainer,
  note?: string,
): PropertyDef {
  return note
    ? { label, type, required, maintainedBy, note }
    : { label, type, required, maintainedBy };
}

/** 尚未补齐的对象：只写名称、文档位置与实施状态 */
export function outside(
  name: string,
  label: string,
  docRef: string,
  implStatus: ImplStatus,
): ObjectDef {
  return {
    name,
    label,
    description: '尚未补齐的对象，属性待写',
    docRef,
    implStatus,
    outsideSlice: true,
    properties: {},
  };
}
