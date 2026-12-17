import { describe, expect, test } from 'bun:test';
import { DomainError, errorMessage } from '../src/common/errors.ts';

describe('errorMessage', () => {
  test('Error 取其消息', () => {
    expect(errorMessage(new Error('数据库忙'), '保存失败')).toBe('数据库忙');
    expect(errorMessage(new DomainError('NOT_FOUND', '评审不存在'))).toBe('评审不存在');
  });

  test('非 Error 或消息为空时用 fallback', () => {
    expect(errorMessage('boom', '保存失败')).toBe('保存失败');
    expect(errorMessage(new Error(''), '保存失败')).toBe('保存失败');
    expect(errorMessage(undefined, '加载失败')).toBe('加载失败');
  });

  test('没给 fallback 时转成字符串', () => {
    expect(errorMessage('boom')).toBe('boom');
    expect(errorMessage(42)).toBe('42');
  });
});
