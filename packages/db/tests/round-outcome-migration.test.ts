import { describe, expect, test } from 'bun:test';
import { DatabaseSync } from 'node:sqlite';
import { loadSqliteMigrations, runMigrations } from '../src/sqlite/migrate.ts';

const migrations = loadSqliteMigrations();

/** 执行到 0020，写入旧的三种结果，再执行之后的迁移 */
function migratedDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const before = migrations.findIndex((m) => m.filename === '0021_round_outcomes.sql');
  runMigrations(db, migrations.slice(0, before));
  const overall = (outcome: string) => JSON.stringify({ passed: outcome === 'PASSED', outcome });
  db.exec(
    `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
     VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
     INSERT INTO project_set (id, code, name) VALUES ('s1', 'S1', '项目集一');
     INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, project_set_id)
     VALUES ('p1', 'P1', '项目一', 'D', 'I', 'u1', 's1');
     INSERT INTO review (id, review_code, title, kind_code, stage_code, status, created_by)
     VALUES ('r1', 'RV-TEST-001', '初验评审', 'PRE_ACCEPT_REVIEW', 'INITIAL_ACCEPTANCE', 'IN_PROGRESS', 'u1');
     INSERT INTO activity (id, review_id, project_id, stage_code, stage_name, stage_order, title, status, created_by)
     VALUES ('a1', 'r1', 'p1', 'INITIAL_ACCEPTANCE', '初验', 3, '初验评审', 'FAILED_FINAL', 'u1');`,
  );
  const insert = db.prepare(
    `INSERT INTO review_execution (id, activity_id, parent_execution_id, depth, sequence_no,
       lifecycle_status, outcome, is_revoked, revoke_reason, rubric_snapshot_json, overall_score_json, created_by)
     VALUES (?, 'a1', ?, ?, ?, 'COMPLETED', ?, ?, ?, '{}', ?, 'u1')`,
  );
  insert.run('e1', null, 1, 1, 'FAILED_RETRYABLE', 0, null, overall('FAILED_RETRYABLE'));
  insert.run('e2a', 'e1', 2, 2, 'PASSED', 1, '材料有误', overall('PASSED'));
  insert.run('e2b', 'e1', 2, 3, 'FAILED_FINAL', 0, null, overall('FAILED_FINAL'));
  insert.run(
    'e3',
    'e2b',
    3,
    4,
    'FAILED_RETRYABLE',
    1,
    '打分中中止',
    JSON.stringify({ abortedBeforeCompletion: true, items: [] }),
  );
  runMigrations(db, migrations);
  return db;
}

describe('SQLite 迁移 0021：每一次的结果只记通过或未通过', () => {
  test('未通过可再评、未通过不可再评都改为未通过，总体评分里的结果一并改；评审项状态不变', () => {
    const db = migratedDb();
    const rows = db
      .prepare(
        `SELECT id, outcome, is_revoked AS revoked, overall_score_json AS overall
         FROM review_execution ORDER BY sequence_no`,
      )
      .all() as Array<{ id: string; outcome: string; revoked: number; overall: string }>;
    expect(rows.map((r) => [r.id, r.outcome, r.revoked])).toEqual([
      ['e1', 'FAILED', 0],
      ['e2a', 'PASSED', 1],
      ['e2b', 'FAILED', 0],
      ['e3', 'FAILED', 1],
    ]);
    expect(rows.map((r) => JSON.parse(r.overall).outcome)).toEqual([
      'FAILED',
      'PASSED',
      'FAILED',
      undefined,
    ]);
    expect(JSON.parse(rows[3]!.overall)).toEqual({ abortedBeforeCompletion: true, items: [] });
    const item = db.prepare(`SELECT status FROM review_item WHERE id = 'a1'`).get() as {
      status: string;
    };
    expect(item.status).toBe('FAILED_FINAL');
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('结果只能是通过或未通过；执行链的部分唯一索引仍在', () => {
    const db = migratedDb();
    expect(() =>
      db.exec(`UPDATE review_execution SET outcome = 'FAILED_FINAL' WHERE id = 'e1'`),
    ).toThrow(/CHECK constraint failed/);
    const indexes = (
      db.prepare(`PRAGMA index_list(review_execution)`).all() as Array<{ name: string }>
    )
      .map((i) => i.name)
      .filter((n) => !n.startsWith('sqlite_'))
      .sort();
    expect(indexes).toEqual([
      'idx_exec_review_item_order',
      'uq_exec_active_child',
      'uq_exec_active_root',
      'uq_exec_in_flight',
    ]);
    expect(() =>
      db.exec(
        `INSERT INTO review_execution (id, review_item_id, parent_execution_id, depth, sequence_no,
           lifecycle_status, rubric_snapshot_json, created_by)
         VALUES ('e9', 'a1', 'e1', 2, 9, 'PREPARING', '{}', 'u1')`,
      ),
    ).toThrow(/UNIQUE constraint failed/);
  });
});
