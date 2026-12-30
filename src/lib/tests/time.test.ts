import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  formatDate,
  formatDateTime,
  fromDateTimeInput,
  parseServerTime,
  toDateTimeInput,
} from '../api.ts';

// 在东京时区验证：UTC 20:00 是本地次日 05:00，按 UTC 截日期或按本地解析 UTC 文本都会出错
const originalTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'Asia/Tokyo';
});
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe('服务端时间的解析与显示', () => {
  test('parseServerTime：ISO 与不带时区的 SQLite 写法都按 UTC 解析', () => {
    const utc = Date.UTC(2026, 11, 16, 20, 0, 0);
    expect(parseServerTime('2026-12-16T20:00:00.000Z')?.getTime()).toBe(utc);
    expect(parseServerTime('2026-12-16 20:00:00')?.getTime()).toBe(utc);
    expect(parseServerTime('2026-12-16T20:00:00')?.getTime()).toBe(utc);
    expect(parseServerTime('2026-12-17T05:00:00+09:00')?.getTime()).toBe(utc);
    expect(parseServerTime('')).toBeNull();
    expect(parseServerTime(null)).toBeNull();
    expect(parseServerTime('坏数据')).toBeNull();
  });

  test('formatDate / formatDateTime 按本地时区显示', () => {
    expect(formatDate('2026-12-16T20:00:00.000Z')).toBe('2026/12/17');
    expect(formatDateTime('2026-12-16 20:00:00')).toBe('2026/12/17 05:00');
    expect(formatDateTime('2026-12-16T20:00:05.000Z', { seconds: true })).toBe(
      '2026/12/17 05:00:05',
    );
    expect(formatDate(null)).toBe('—');
    expect(formatDateTime('坏数据')).toBe('坏数据');
  });
});

describe('时间输入框的换算', () => {
  test('服务端时间按本地时区填进输入框，输入框的值按本地时区换成 ISO', () => {
    expect(toDateTimeInput('2026-12-16T20:00:00.000Z')).toBe('2026-12-17T05:00');
    expect(toDateTimeInput('2026-12-16 20:00:00')).toBe('2026-12-17T05:00');
    expect(toDateTimeInput(null)).toBe('');
    expect(fromDateTimeInput('2026-12-17T05:00')).toBe('2026-12-16T20:00:00.000Z');
    expect(fromDateTimeInput('')).toBeNull();
    expect(fromDateTimeInput('坏数据')).toBeNull();
  });
});
