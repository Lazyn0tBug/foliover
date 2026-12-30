import { describe, expect, test } from 'bun:test';
import { DatabaseSync } from 'node:sqlite';
import { loadSqliteMigrations, runMigrations } from '../src/sqlite/migrate.ts';

const migrations = loadSqliteMigrations();
const DECISIVE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01';
const ADVISORY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03';

/**
 * 执行到 0021，写入旧数据，再执行之后的迁移。
 * 项目一：立项通过，系统设计评审次数用尽（从前推成研发中止）；初验还没有评审。
 * 项目二：系统设计次数用尽，但另一个系统设计评审项通过了（不是研发中止）。
 * 项目三：只有建议性评审次数用尽（不是研发中止）。
 */
function migratedDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const before = migrations.findIndex((m) => m.filename === '0022_confirmations.sql');
  runMigrations(db, migrations.slice(0, before));
  db.exec(
    `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
     VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
     INSERT INTO project_set (id, code, name) VALUES ('s1', 'S1', '项目集一');`,
  );
  const project = db.prepare(
    `INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, project_set_id)
     VALUES (?, ?, ?, 'D', 'I', 'u1', 's1')`,
  );
  const review = db.prepare(
    `INSERT INTO review (id, review_code, title, kind_code, stage_code, review_model_id, status, created_by)
     VALUES (?, ?, ?, 'INIT_REVIEW', ?, ?, 'IN_PROGRESS', 'u1')`,
  );
  const item = db.prepare(
    `INSERT INTO activity (id, project_id, review_id, activity_type, stage_code, stage_name, stage_order,
       title, status, current_execution_id, created_by)
     VALUES (?, ?, ?, 'REVIEW', ?, ?, ?, '评审项', ?, NULL, 'u1')`,
  );
  const exec = db.prepare(
    `INSERT INTO review_execution (id, activity_id, depth, sequence_no, lifecycle_status, outcome,
       is_revoked, revoke_reason, rubric_snapshot_json, completed_by, completed_at, created_by)
     VALUES (?, ?, 1, ?, ?, ?, ?, ?, '{}', 'u1', '2026-12-01 08:00:00', 'u1')`,
  );
  const current = db.prepare(`UPDATE activity SET current_execution_id = ? WHERE id = ?`);

  for (const p of ['p1', 'p2', 'p3']) project.run(p, p.toUpperCase(), `项目${p}`);
  review.run('r-init', 'R1', '立项评审', 'INITIATION', DECISIVE);
  review.run('r-design', 'R2', '系统设计评审', 'DAILY', DECISIVE);
  review.run('r-design2', 'R3', '系统设计复评', 'DAILY', DECISIVE);
  review.run('r-accept', 'R4', '初验评审', 'INITIAL_ACCEPTANCE', DECISIVE);
  review.run('r-advice', 'R5', '建议性评审', 'DAILY', ADVISORY);

  item.run('a1-init', 'p1', 'r-init', 'INITIATION', '立项', 1, 'PASSED');
  exec.run('e1-init', 'a1-init', 1, 'COMPLETED', 'PASSED', 0, null);
  current.run('e1-init', 'a1-init');
  item.run('a1-design', 'p1', 'r-design', 'DAILY', '日常管理', 2, 'FAILED_FINAL');
  exec.run('e1-d1', 'a1-design', 2, 'COMPLETED', 'FAILED', 0, null);
  exec.run('e1-d0', 'a1-design', 1, 'COMPLETED', 'PASSED', 1, '计分有误');
  current.run('e1-d1', 'a1-design');
  item.run('a1-accept', 'p1', 'r-accept', 'INITIAL_ACCEPTANCE', '初验', 3, 'PENDING');

  item.run('a2-design', 'p2', 'r-design', 'DAILY', '日常管理', 2, 'FAILED_FINAL');
  exec.run('e2-d1', 'a2-design', 3, 'COMPLETED', 'FAILED', 0, null);
  current.run('e2-d1', 'a2-design');
  item.run('a2-design2', 'p2', 'r-design2', 'DAILY', '日常管理', 2, 'PASSED');
  exec.run('e2-d2', 'a2-design2', 4, 'COMPLETED', 'PASSED', 0, null);
  current.run('e2-d2', 'a2-design2');
  item.run('a2-accept', 'p2', 'r-accept', 'INITIAL_ACCEPTANCE', '初验', 3, 'PENDING');

  item.run('a3-advice', 'p3', 'r-advice', 'DAILY', '日常管理', 2, 'FAILED_FINAL');
  exec.run('e3-a1', 'a3-advice', 5, 'COMPLETED', 'FAILED', 0, null);
  current.run('e3-a1', 'a3-advice');
  item.run('a3-accept', 'p3', 'r-accept', 'INITIAL_ACCEPTANCE', '初验', 3, 'PENDING');
  exec.run('e3-prep', 'a3-accept', 6, 'PREPARING', null, 0, null);

  runMigrations(db, migrations);
  return db;
}

describe('SQLite 迁移 0022：确认登记', () => {
  test('已出分、未作废的每一次补登评审确认，结果照原样', () => {
    const db = migratedDb();
    const rows = db
      .prepare(
        `SELECT target_id AS target, project_id AS project, result, basis, registered_by AS by,
                registered_at AS at, material_refs_json AS refs
         FROM confirmation WHERE kind = 'REVIEW_RESULT' ORDER BY target_id`,
      )
      .all() as Array<Record<string, string>>;
    expect(rows.map((r) => [r.target, r.project, r.result, r.basis])).toEqual([
      ['e1-d1', 'p1', 'FAILED', 'MIGRATED'],
      ['e1-init', 'p1', 'PASSED', 'MIGRATED'],
      ['e2-d1', 'p2', 'FAILED', 'MIGRATED'],
      ['e2-d2', 'p2', 'PASSED', 'MIGRATED'],
      ['e3-a1', 'p3', 'FAILED', 'MIGRATED'],
    ]);
    expect(rows.every((r) => r.by === 'u1' && r.at === '2026-12-01 08:00:00')).toBe(true);
    expect(rows.every((r) => r.refs === '[]')).toBe(true);
    expect(new Set(rows.map((r) => r.target)).size).toBe(rows.length);
  });

  test('从前推成研发中止的项目补登研发中止，没有结论的评审项关闭；别的项目不动', () => {
    const db = migratedDb();
    const terminations = db
      .prepare(
        `SELECT project_id AS project, result, note FROM confirmation
         WHERE kind = 'RESEARCH_TERMINATION'`,
      )
      .all() as Array<Record<string, string>>;
    expect(terminations).toEqual([
      { project: 'p1', result: 'TERMINATED', note: '迁移补登：评审次数用尽仍未通过' },
    ]);
    const status = (id: string) =>
      (db.prepare(`SELECT status FROM activity WHERE id = ?`).get(id) as { status: string }).status;
    expect(status('a1-accept')).toBe('CLOSED');
    expect(status('a1-design')).toBe('FAILED_FINAL');
    expect(status('a1-init')).toBe('PASSED');
    expect(status('a2-accept')).toBe('PENDING');
    expect(status('a3-accept')).toBe('PENDING');
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('种类、对象与结果要配对；一条登记只能被更正一次', () => {
    const db = migratedDb();
    const insert = db.prepare(
      `INSERT INTO confirmation (id, kind, target_type, target_id, project_id, result, supersedes_id, registered_by)
       VALUES (?, ?, ?, ?, 'p2', ?, ?, 'u1')`,
    );
    expect(() => insert.run('x1', 'REVIEW_RESULT', 'PROJECT', 'p2', 'PASSED', null)).toThrow(
      /CHECK constraint failed/,
    );
    expect(() => insert.run('x2', 'RESEARCH_TERMINATION', 'PROJECT', 'p2', 'PASSED', null)).toThrow(
      /CHECK constraint failed/,
    );
    insert.run('t1', 'RESEARCH_TERMINATION', 'PROJECT', 'p2', 'TERMINATED', null);
    insert.run('t2', 'RESEARCH_TERMINATION', 'PROJECT', 'p2', 'REVOKED', 't1');
    expect(() =>
      insert.run('t3', 'RESEARCH_TERMINATION', 'PROJECT', 'p2', 'REVOKED', 't1'),
    ).toThrow(/UNIQUE constraint failed/);
  });
});
