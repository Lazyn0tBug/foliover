import { describe, expect, test } from 'bun:test';
import { DatabaseSync } from 'node:sqlite';
import { loadSqliteMigrations, runMigrations } from '../src/sqlite/migrate.ts';

const migrations = loadSqliteMigrations();

/**
 * 执行到 0022，写入旧数据，再执行之后的迁移。
 * 评审一：项目一开评过两次（第二次在打分中），项目二只有作废的筹备，项目三还没开评。
 * 评审二：还没有开评。
 */
function migratedDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const before = migrations.findIndex((m) => m.filename === '0023_review_sessions.sql');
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
    `INSERT INTO review (id, review_code, title, kind_code, stage_code, status, created_by)
     VALUES (?, ?, ?, 'INIT_REVIEW', 'INITIATION', ?, 'u1')`,
  );
  const item = db.prepare(
    `INSERT INTO activity (id, project_id, review_id, activity_type, stage_code, stage_name, stage_order,
       title, status, created_by)
     VALUES (?, ?, ?, 'REVIEW', 'INITIATION', '立项', 1, '评审项', ?, 'u1')`,
  );
  const exec = db.prepare(
    `INSERT INTO review_execution (id, activity_id, parent_execution_id, depth, sequence_no, lifecycle_status, outcome,
       is_revoked, revoke_reason, submitted_expert_count, overall_score_json, rubric_snapshot_json, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN '作废' END, 0, ?, '{}', 'u1', ?)`,
  );
  for (const p of ['p1', 'p2', 'p3']) project.run(p, p.toUpperCase(), `项目${p}`);
  review.run('r1', 'R1', '立项评审', 'IN_PROGRESS');
  review.run('r2', 'R2', '初验评审', 'PLANNING');
  item.run('a1', 'p1', 'r1', 'IN_PROGRESS');
  exec.run('e1a', 'a1', null, 1, 1, 'COMPLETED', 'FAILED', 0, 0, null, '2026-12-01 08:00:00');
  exec.run('e1b', 'a1', 'e1a', 2, 2, 'SCORING', null, 0, 0, null, '2026-12-05 08:00:00');
  item.run('a2', 'p2', 'r1', 'PENDING');
  exec.run(
    'e2',
    'a2',
    null,
    1,
    3,
    'COMPLETED',
    'FAILED',
    1,
    1,
    '{"abortedBeforeCompletion":true}',
    '2026-11-30 08:00:00',
  );
  item.run('a3', 'p3', 'r1', 'PENDING');
  item.run('a4', 'p1', 'r2', 'PENDING');
  runMigrations(db, migrations);
  return db;
}

describe('SQLite 迁移 0023：评审会与日程', () => {
  test('开评过的评审补一场第 1 场，时间取最早开评的时间；没开评的不补', () => {
    const db = migratedDb();
    const rows = db
      .prepare(`SELECT review_id, seq, title, scheduled_at FROM review_session ORDER BY review_id`)
      .all() as any[];
    expect(rows.map((r) => [r.review_id, r.seq, r.title])).toEqual([['r1', 1, '第 1 场']]);
    expect(rows[0].scheduled_at).toBe('2026-12-01 08:00:00');
  });

  test('开评过的评审项补一条日程，对应最后一次；只有作废筹备的与没开评的不补', () => {
    const db = migratedDb();
    const items = db
      .prepare(
        `SELECT review_item_id, execution_id, planned_at, started_at, cancelled_at FROM review_session_item`,
      )
      .all() as any[];
    expect(items).toEqual([
      {
        review_item_id: 'a1',
        execution_id: 'e1b',
        planned_at: '2026-12-05 08:00:00',
        started_at: '2026-12-05 08:00:00',
        cancelled_at: null,
      },
    ]);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});
