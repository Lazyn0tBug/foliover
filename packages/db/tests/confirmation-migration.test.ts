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

describe('SQLite 迁移 0022 → 0029：确认登记拆散与无损迁移', () => {
  test('已出分、未作废的每一次评审确认已迁入 review_execution 自持列，confirmation 表已删除', () => {
    const db = migratedDb();
    const exists = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'confirmation'`)
      .get();
    expect(exists).toBeUndefined();

    const rows = db
      .prepare(
        `SELECT e.id AS target, a.project_id AS project, e.outcome AS result,
                e.confirm_basis AS basis, e.confirmed_by AS by, e.confirmed_at AS at,
                e.confirm_material_refs_json AS refs
         FROM review_execution e
         JOIN review_item a ON a.id = e.review_item_id
         WHERE e.confirmed_at IS NOT NULL
         ORDER BY e.id`,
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

  test('从前推成研发中止的项目已迁入 project_termination，立项确认已迁入 task_item_conclusion', () => {
    const db = migratedDb();
    const terminations = db
      .prepare(
        `SELECT project_id AS project, termination_kind AS kind, reason FROM project_termination`,
      )
      .all() as Array<Record<string, string>>;
    expect(terminations).toEqual([
      {
        project: 'p1',
        kind: 'RESEARCH_TERMINATION',
        reason: '迁移补登：评审次数用尽仍未通过',
      },
    ]);
    const conclusions = db
      .prepare(
        `SELECT project_id AS project, conclusion_kind AS kind, result FROM task_item_conclusion`,
      )
      .all() as Array<Record<string, string>>;
    expect(conclusions).toEqual([
      { project: 'p1', kind: 'INITIATION_CONFIRMATION', result: 'INITIATED' },
    ]);
    const status = (id: string) =>
      (db.prepare(`SELECT status FROM review_item WHERE id = ?`).get(id) as { status: string })
        .status;
    expect(status('a1-accept')).toBe('CLOSED');
    expect(status('a1-design')).toBe('FAILED_FINAL');
    expect(status('a1-init')).toBe('PASSED');
    expect(status('a2-accept')).toBe('PENDING');
    expect(status('a3-accept')).toBe('PENDING');
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('新表约束：任务项结论根记录与更正链唯一，项目终止单项目唯一且不可撤销', () => {
    const db = migratedDb();
    const insConclusion = db.prepare(
      `INSERT INTO task_item_conclusion (id, project_id, conclusion_kind, result, supersedes_id, registered_by)
       VALUES (?, 'p2', ?, ?, ?, 'u1')`,
    );
    expect(() => insConclusion.run('x1', 'INVALID_KIND', 'PASSED', null)).toThrow(
      /CHECK constraint failed/,
    );
    insConclusion.run('c1', 'INCOME_AUDIT_CONFIRMATION', 'NOT_MET', null);
    // 同一项目同一种结论不能并发插入两条根记录
    expect(() => insConclusion.run('c1-dup', 'INCOME_AUDIT_CONFIRMATION', 'MET', null)).toThrow(
      /UNIQUE constraint failed/,
    );
    // 更正链：一条结论只能被更正一次
    insConclusion.run('c2', 'INCOME_AUDIT_CONFIRMATION', 'MET', 'c1');
    expect(() => insConclusion.run('c3', 'INCOME_AUDIT_CONFIRMATION', 'NOT_MET', 'c1')).toThrow(
      /UNIQUE constraint failed/,
    );

    const insTerm = db.prepare(
      `INSERT INTO project_termination (id, project_id, termination_kind, reason, registered_by)
       VALUES (?, ?, ?, '原因', 'u1')`,
    );
    expect(() => insTerm.run('t0', 'p2', 'INVALID_TERM')).toThrow(/CHECK constraint failed/);
    insTerm.run('t1', 'p2', 'RESEARCH_TERMINATION');
    // 不可撤销、单项目至多一条终止登记
    expect(() => insTerm.run('t2', 'p2', 'INITIATION_RETURN')).toThrow(/UNIQUE constraint failed/);
  });
});
