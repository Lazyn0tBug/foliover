import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { getTableName } from 'drizzle-orm';
import {
  V1_TABLE_TOPOLOGY,
  booleanToSqliteInt,
  jsonValueToSqliteText,
  parseJsonSafe,
  parsePgDumpMajorVersion,
  parseServerMajorVersionNum,
  pgTimestampToSqliteUtc,
  sqliteIntToBoolean,
  sqliteTextToPgTimestamp,
} from '../src/pg/converters.ts';
import { capabilityAsset, entityLink, v1PgTables } from '../src/pg/schema.ts';
import { openDatabase, runMigrations } from '../src/schema.ts';
import { createRepositoryContext } from '../../infrastructure/src/repositories/factory.ts';

describe('@foliover/db PG17 schema parity & bidirectional converters', () => {
  it('all 26 V1 tables exist in Drizzle PG schema, 0001_init_v1.sql DDL, and SQLite DDL', () => {
    expect(V1_TABLE_TOPOLOGY).toHaveLength(26);

    const drizzleTableNames = new Set(Object.values(v1PgTables).map((t) => getTableName(t)));
    expect(drizzleTableNames.size).toBe(26);

    const pgSql = fs.readFileSync(path.resolve(process.cwd(), 'packages/db/src/pg/migrations/0001_init_v1.sql'), 'utf8');
    const sqliteSrc = fs.readFileSync(path.resolve(process.cwd(), 'packages/db/src/schema.ts'), 'utf8');

    for (const tbl of V1_TABLE_TOPOLOGY) {
      expect(drizzleTableNames.has(tbl)).toBe(true);
      expect(pgSql).toContain(`CREATE TABLE IF NOT EXISTS ${tbl}`);
      expect(sqliteSrc).toContain(`CREATE TABLE IF NOT EXISTS ${tbl}`);
    }

    // V3 tables stay defined in Drizzle PG schema but deferred from V1 SQL DDL
    expect(getTableName(capabilityAsset)).toBe('capability_asset');
    expect(getTableName(entityLink)).toBe('entity_link');
    expect(pgSql).not.toContain('CREATE TABLE IF NOT EXISTS capability_asset');
    expect(pgSql).not.toContain('CREATE TABLE IF NOT EXISTS entity_link');
  });

  it('bidirectional converters preserve timestamps, booleans, JSON payloads, and pg_dump major versions', () => {
    expect(sqliteTextToPgTimestamp('2026-11-27 09:52:17')).toBe('2026-11-27T09:52:17Z');
    expect(sqliteTextToPgTimestamp(null)).toBeNull();
    expect(pgTimestampToSqliteUtc(new Date('2026-11-27T09:52:17.123Z'))).toBe('2026-11-27 09:52:17');
    expect(pgTimestampToSqliteUtc('2026-11-27T09:52:17Z')).toBe('2026-11-27 09:52:17');

    expect(sqliteIntToBoolean(1)).toBe(true);
    expect(sqliteIntToBoolean(0)).toBe(false);
    expect(booleanToSqliteInt(true)).toBe(1);
    expect(booleanToSqliteInt(false)).toBe(0);

    expect(parseJsonSafe<{ a: number }>('{"a":1}', { a: 0 })).toEqual({ a: 1 });
    expect(jsonValueToSqliteText({ a: 1 })).toBe('{"a":1}');

    expect(parsePgDumpMajorVersion('pg_dump (PostgreSQL) 17.4')).toBe(17);
    expect(parsePgDumpMajorVersion('pg_dump (PostgreSQL) 16.8 (Ubuntu 16.8-1)')).toBe(16);
    expect(parseServerMajorVersionNum('170004')).toBe(17);
    expect(parseServerMajorVersionNum(160008)).toBe(16);
  });

  it('SQLite migration & seed works end-to-end and postgres driver fails fast without DATABASE_URL', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name).sort()).toEqual([...V1_TABLE_TOPOLOGY].sort());
    db.close();

    const prevUrl = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      await expect(createRepositoryContext({ driver: 'postgres' })).rejects.toThrow('DATABASE_URL');
    } finally {
      if (prevUrl !== undefined) process.env.DATABASE_URL = prevUrl;
    }
  });
});
