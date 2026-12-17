import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'pathe';
import { getTableName } from 'drizzle-orm';
import {
  V5_TABLE_TOPOLOGY,
  booleanToSqliteInt,
  jsonValueToSqliteText,
  parseJsonSafe,
  parsePgDumpMajorVersion,
  parseServerMajorVersionNum,
  pgTimestampToSqliteUtc,
  sqliteIntToBoolean,
  sqliteTextToPgTimestamp,
} from '../src/pg/converters.ts';
import { capabilityAsset, entityLink, v5PgTables } from '../src/pg/schema.ts';
import { openDatabase, runMigrations } from '../src/schema.ts';
import { seedDatabase } from '../src/seed.ts';
import {
  SEED_ACT1_INIT_ID,
  SEED_EXEC1_INIT_ID,
  SEED_RUBRICS,
  SEED_USERS,
} from '../src/seed-data.ts';

describe('@foliover/db v5.3 PG17 schema parity, partial unique indexes & converters', () => {
  it('all 26 tables (19 v5.3 + 6 v6 + 1 v7.4) exist in Drizzle PG schema, PG migrations, and SQLite DDL', () => {
    expect(V5_TABLE_TOPOLOGY).toHaveLength(26);

    const drizzleTableNames = new Set(Object.values(v5PgTables).map((t) => getTableName(t)));
    expect(drizzleTableNames.size).toBe(26);

    // 所有迁移文件按顺序拼接后，必须建出全部表
    const migrationsDir = path.resolve(process.cwd(), 'packages/db/src/pg/migrations');
    const pgSql = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
      .join('\n');
    const sqliteSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'packages/db/src/schema.ts'),
      'utf8',
    );

    for (const tbl of V5_TABLE_TOPOLOGY) {
      expect(drizzleTableNames.has(tbl)).toBe(true);
      expect(pgSql).toContain(`CREATE TABLE IF NOT EXISTS ${tbl}`);
      // v7.3：rubric 的 SQLite DDL 由 rubricTableDdl() 生成（迁移时复用同一份定义）
      const sqliteHasTable =
        sqliteSrc.includes(`CREATE TABLE IF NOT EXISTS ${tbl}\n`) ||
        sqliteSrc.includes(`CREATE TABLE IF NOT EXISTS ${tbl} (`) ||
        sqliteSrc.includes(`\${rubricTableDdl('${tbl}')}`);
      expect(sqliteHasTable).toBe(true);
    }

    // Partial unique indexes for branching linked list must exist in both engines
    for (const idxName of ['uq_exec_active_root', 'uq_exec_active_child', 'uq_exec_in_flight']) {
      expect(pgSql).toContain(idxName);
      expect(sqliteSrc).toContain(idxName);
    }

    // Future tables stay defined in Drizzle PG schema but deferred from SQL DDL
    expect(getTableName(capabilityAsset)).toBe('capability_asset');
    expect(getTableName(entityLink)).toBe('entity_link');
    expect(pgSql).not.toContain('CREATE TABLE IF NOT EXISTS capability_asset');
    expect(pgSql).not.toContain('CREATE TABLE IF NOT EXISTS entity_link');
  });

  it('bidirectional converters preserve timestamps, booleans, JSON payloads, and pg_dump major versions', () => {
    expect(sqliteTextToPgTimestamp('2026-11-27 09:52:17')).toBe('2026-11-27T09:52:17.000Z');
    expect(sqliteTextToPgTimestamp(null)).toBeNull();
    expect(pgTimestampToSqliteUtc(new Date('2026-11-27T09:52:17.123Z'))).toBe(
      '2026-11-27 09:52:17',
    );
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

  it('SQLite migration, seed & branching linked-list partial unique indexes enforce structural integrity', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    await seedDatabase(db);

    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name).sort()).toEqual([...V5_TABLE_TOPOLOGY].sort());

    const snapshotJson = JSON.stringify(SEED_RUBRICS[0].schemaJson);
    const pmoId = SEED_USERS[1].id;

    // 1. uq_exec_active_root prevents a second un-revoked root execution on same activity
    expect(() => {
      db.prepare(
        `INSERT INTO review_execution (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_snapshot_json, created_by)
         VALUES ('00000000-0000-4000-8000-000000000091', ?, NULL, 1, 2, 'COMPLETED', 'PASSED', 0, ?, ?)`,
      ).run(SEED_ACT1_INIT_ID, snapshotJson, pmoId);
    }).toThrow();

    // 2. uq_exec_in_flight rejects two simultaneous PREPARING/SCORING executions on same activity
    db.prepare(
      `INSERT INTO review_execution (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_snapshot_json, created_by)
       VALUES ('00000000-0000-4000-8000-000000000092', ?, ?, 2, 2, 'PREPARING', NULL, 0, ?, ?)`,
    ).run(SEED_ACT1_INIT_ID, SEED_EXEC1_INIT_ID, snapshotJson, pmoId);

    // 3. uq_exec_active_child + uq_exec_in_flight reject second un-revoked child under same parent
    expect(() => {
      db.prepare(
        `INSERT INTO review_execution (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_snapshot_json, created_by)
         VALUES ('00000000-0000-4000-8000-000000000093', ?, ?, 2, 3, 'COMPLETED', 'PASSED', 0, ?, ?)`,
      ).run(SEED_ACT1_INIT_ID, SEED_EXEC1_INIT_ID, snapshotJson, pmoId);
    }).toThrow();

    // 4. After revoking node ...92, a new non-revoked child under SEED_EXEC1_INIT_ID succeeds (branching!)
    db.prepare(
      `UPDATE review_execution
       SET lifecycle_status = 'COMPLETED', outcome = 'FAILED_RETRYABLE', is_revoked = 1, revoke_reason = '重测'
       WHERE id = '00000000-0000-4000-8000-000000000092'`,
    ).run();

    db.prepare(
      `INSERT INTO review_execution (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_snapshot_json, created_by)
       VALUES ('00000000-0000-4000-8000-000000000094', ?, ?, 2, 4, 'SCORING', NULL, 0, ?, ?)`,
    ).run(SEED_ACT1_INIT_ID, SEED_EXEC1_INIT_ID, snapshotJson, pmoId);

    db.close();
  });
});
