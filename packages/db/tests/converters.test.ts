import { expect, test } from 'bun:test';
import {
  booleanToSqliteInt,
  jsonValueToSqliteText,
  parseJsonSafe,
  parsePgDumpMajorVersion,
  parseServerMajorVersionNum,
  pgTimestampToSqliteUtc,
  sqliteIntToBoolean,
  sqliteTextToPgTimestamp,
} from '../src/pg/converters.ts';

test('SQLite 与 PostgreSQL 之间的时间、布尔、JSON 转换，以及 pg_dump 主版本解析', () => {
  expect(sqliteTextToPgTimestamp('2026-11-27 09:52:17')).toBe('2026-11-27T09:52:17.000Z');
  expect(sqliteTextToPgTimestamp(null)).toBeNull();
  expect(pgTimestampToSqliteUtc(new Date('2026-11-27T09:52:17.123Z'))).toBe('2026-11-27 09:52:17');
  expect(pgTimestampToSqliteUtc('2026-11-27T09:52:17Z')).toBe('2026-11-27 09:52:17');

  expect(sqliteIntToBoolean(1)).toBe(true);
  expect(sqliteIntToBoolean(0)).toBe(false);
  expect(booleanToSqliteInt(true)).toBe(1);
  expect(booleanToSqliteInt(false)).toBe(0);

  expect(parseJsonSafe<{ a: number }>('{"a":1}', { a: 0 })).toEqual({ a: 1 });
  expect(jsonValueToSqliteText({ a: 1 })).toBe('{"a":1}');
  // jsonb 顶层是字符串时，postgres.js 给的是 JS 字符串，写进 SQLite 要带引号
  expect(jsonValueToSqliteText('2026-12-17')).toBe('"2026-12-17"');
  expect(jsonValueToSqliteText(null, 'null')).toBe('null');

  expect(parsePgDumpMajorVersion('pg_dump (PostgreSQL) 17.4')).toBe(17);
  expect(parsePgDumpMajorVersion('pg_dump (PostgreSQL) 16.8 (Ubuntu 16.8-1)')).toBe(16);
  expect(parseServerMajorVersionNum('170004')).toBe(17);
  expect(parseServerMajorVersionNum(160008)).toBe(16);
});
