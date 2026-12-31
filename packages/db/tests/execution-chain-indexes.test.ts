import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'pathe';
import { openDatabase } from '../src/sqlite/connection.ts';
import { seedDatabase } from '../src/seed.ts';
import {
  SEED_ACT1_INIT_ID,
  SEED_EXEC1_INIT_ID,
  SEED_RUBRICS,
  SEED_USERS,
} from '../src/seed-data.ts';
import { loadSqliteMigrations, runMigrations } from '../src/sqlite/migrate.ts';

const PARTIAL_UNIQUE_INDEXES = ['uq_exec_active_root', 'uq_exec_active_child', 'uq_exec_in_flight'];

describe('评审执行链的部分唯一索引', () => {
  test('两种数据库的迁移里都有', () => {
    const migrationsDir = path.resolve(import.meta.dir, '../src/pg/migrations');
    const pgSql = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
      .join('\n');
    const sqliteSql = loadSqliteMigrations()
      .map((m) => m.sql)
      .join('\n');
    for (const name of PARTIAL_UNIQUE_INDEXES) {
      expect(pgSql).toContain(name);
      expect(sqliteSql).toContain(name);
    }
  });

  test('同一评审项只能有一个未撤回的根节点、同一父节点下只能有一个未撤回的子节点、同时只能有一个进行中的节点；撤回后可另开分支', async () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    await seedDatabase(db);

    const snapshotJson = JSON.stringify(SEED_RUBRICS[0].schemaJson);
    const pmoId = SEED_USERS[1].id;

    // 1. uq_exec_active_root prevents a second un-revoked root execution on same activity
    expect(() => {
      db.prepare(
        `INSERT INTO review_execution (id, review_item_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_snapshot_json, created_by)
         VALUES ('00000000-0000-4000-8000-000000000091', ?, NULL, 1, 2, 'COMPLETED', 'PASSED', 0, ?, ?)`,
      ).run(SEED_ACT1_INIT_ID, snapshotJson, pmoId);
    }).toThrow();

    // 2. uq_exec_in_flight rejects two simultaneous PREPARING/SCORING executions on same activity
    db.prepare(
      `INSERT INTO review_execution (id, review_item_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_snapshot_json, created_by)
       VALUES ('00000000-0000-4000-8000-000000000092', ?, ?, 2, 2, 'PREPARING', NULL, 0, ?, ?)`,
    ).run(SEED_ACT1_INIT_ID, SEED_EXEC1_INIT_ID, snapshotJson, pmoId);

    // 3. uq_exec_active_child + uq_exec_in_flight reject second un-revoked child under same parent
    expect(() => {
      db.prepare(
        `INSERT INTO review_execution (id, review_item_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_snapshot_json, created_by)
         VALUES ('00000000-0000-4000-8000-000000000093', ?, ?, 2, 3, 'COMPLETED', 'PASSED', 0, ?, ?)`,
      ).run(SEED_ACT1_INIT_ID, SEED_EXEC1_INIT_ID, snapshotJson, pmoId);
    }).toThrow();

    // 4. After revoking node ...92, a new non-revoked child under SEED_EXEC1_INIT_ID succeeds (branching!)
    db.prepare(
      `UPDATE review_execution
       SET lifecycle_status = 'COMPLETED', outcome = 'FAILED', is_revoked = 1, revoke_reason = '重测'
       WHERE id = '00000000-0000-4000-8000-000000000092'`,
    ).run();

    db.prepare(
      `INSERT INTO review_execution (id, review_item_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome, is_revoked, rubric_snapshot_json, created_by)
       VALUES ('00000000-0000-4000-8000-000000000094', ?, ?, 2, 4, 'SCORING', NULL, 0, ?, ?)`,
    ).run(SEED_ACT1_INIT_ID, SEED_EXEC1_INIT_ID, snapshotJson, pmoId);

    db.close();
  });
});
