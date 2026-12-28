import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { DatabaseSync } from 'node:sqlite';
import {
  describeStructure,
  compareStructure,
  loadSqliteMigrations,
  readSchemaVersion,
  runMigrations,
} from '../src/sqlite/migrate.ts';
import { removeTempDir } from '../../infrastructure/tests/support/temp-dir.ts';

const migrations = loadSqliteMigrations();
const baseline = migrations[0]!;

function memoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

/** 改成编号迁移之前建的库：结构由基线建出，但没有版本号 */
function unversionedDb(): DatabaseSync {
  const db = memoryDb();
  db.exec(baseline.sql);
  expect(readSchemaVersion(db)).toBe(0);
  return db;
}

const tmpDirs: string[] = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) removeTempDir(dir);
});

function migrationDir(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-sqlite-migrations-'));
  tmpDirs.push(dir);
  for (const [name, sql] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), sql);
  return dir;
}

describe('SQLite 编号迁移', () => {
  test('新库执行基线并记下版本号，再次执行什么都不做', () => {
    const db = memoryDb();
    expect(runMigrations(db).applied).toEqual(migrations.map((m) => m.filename));
    expect(readSchemaVersion(db)).toBe(migrations.length);
    expect(runMigrations(db).applied).toEqual([]);
  });

  test('之后的编号文件按顺序执行；失败的文件整体撤回，版本号停在上一个', () => {
    const dir = migrationDir({
      '0001_baseline.sql': baseline.sql,
      '0002_user_nickname.sql': 'ALTER TABLE sys_user ADD COLUMN nickname TEXT;',
      '0003_broken.sql':
        'ALTER TABLE sys_user ADD COLUMN motto TEXT;\nALTER TABLE no_such_table ADD COLUMN x TEXT;',
    });
    const db = memoryDb();
    expect(() => runMigrations(db, loadSqliteMigrations(dir))).toThrow(/no_such_table/);
    expect(readSchemaVersion(db)).toBe(2);
    const cols = (db.prepare('PRAGMA table_info(sys_user)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(cols).toContain('nickname');
    expect(cols).not.toContain('motto');
  });

  test('库的版本号比程序认识的新时拒绝启动', () => {
    const db = memoryDb();
    runMigrations(db);
    db.exec(`PRAGMA user_version = ${migrations.length + 1};`);
    expect(() => runMigrations(db)).toThrow(/比程序认识的/);
  });

  test('迁移文件名不合规或编号不连续时报错', () => {
    expect(() => loadSqliteMigrations(migrationDir({ '0001-baseline.sql': '' }))).toThrow(
      /文件名不合规/,
    );
    expect(() =>
      loadSqliteMigrations(migrationDir({ '0001_a.sql': '', '0003_c.sql': '' })),
    ).toThrow(/从 0001 起连续/);
  });
});

describe('没有版本号的旧 SQLite 库', () => {
  test('结构与基线一致：记为版本 1，数据保留', () => {
    const db = unversionedDb();
    db.exec(`INSERT INTO sys_config (config_key, config_value) VALUES ('k', 'v');`);
    expect(runMigrations(db).applied).toEqual(migrations.slice(1).map((m) => m.filename));
    expect(readSchemaVersion(db)).toBe(migrations.length);
    expect(db.prepare(`SELECT config_value FROM sys_config WHERE config_key = 'k'`).get()).toEqual({
      config_value: 'v',
    });
  });

  test('只缺索引或整张表：补上后记为版本 1', () => {
    const db = unversionedDb();
    db.exec('DROP INDEX idx_exec_activity; DROP TABLE dashboard_analysis;');
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    const names = (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE name IN ('idx_exec_activity', 'dashboard_analysis')`,
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(names.sort()).toEqual(['dashboard_analysis', 'idx_exec_activity']);
  });

  test('列与基线不一致：提示重建，库保持原样', () => {
    const db = unversionedDb();
    db.exec('ALTER TABLE review DROP COLUMN rubric_lock_expires_at;');
    db.exec('DROP TABLE dashboard_analysis;');
    expect(() => runMigrations(db)).toThrow(
      /review 缺少列 rubric_lock_expires_at TEXT[\s\S]*bun run db:reset -- --yes/,
    );
    expect(readSchemaVersion(db)).toBe(0);
    expect(
      db.prepare(`SELECT name FROM sqlite_master WHERE name = 'dashboard_analysis'`).get(),
    ).toBeUndefined();
  });

  test('基线无法在旧表上执行（索引用到旧表没有的列）：同样提示重建', () => {
    const db = unversionedDb();
    db.exec('DROP INDEX idx_review_rubric; ALTER TABLE review DROP COLUMN rubric_id;');
    expect(() => runMigrations(db)).toThrow(/review 缺少列 rubric_id/);
    expect(readSchemaVersion(db)).toBe(0);
  });

  test('多出的列与多出的触发器都算不一致', () => {
    const reference = memoryDb();
    reference.exec(baseline.sql);
    const expected = describeStructure(reference);

    const extraColumn = unversionedDb();
    extraColumn.exec('ALTER TABLE project ADD COLUMN legacy_flag INTEGER;');
    expect(compareStructure(expected, describeStructure(extraColumn))).toEqual([
      'project 多出列 legacy_flag INTEGER',
    ]);

    const extraTrigger = unversionedDb();
    extraTrigger.exec(
      `CREATE TRIGGER trg_legacy BEFORE DELETE ON project BEGIN SELECT RAISE(ABORT, 'x'); END;`,
    );
    expect(compareStructure(expected, describeStructure(extraTrigger))).toEqual([
      '多出触发器 trg_legacy',
    ]);
  });

  test('0003 去掉 long_job.kind 的 CHECK：重建表后原有任务保留，新种类可写入，状态仍受限', () => {
    const db = memoryDb();
    const upTo2 = migrations.slice(0, 2);
    expect(runMigrations(db, upTo2).applied).toEqual(upTo2.map((m) => m.filename));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
       INSERT INTO long_job (id, kind, status, target_type, target_id, result_json, trace_id, created_by, finished_at)
       VALUES ('j1', 'RUBRIC_COPILOT', 'SUCCEEDED', 'REVIEW', 'r1', '{"ok":true}', 't1', 'u1', datetime('now'));`,
    );
    // 0002 的 CHECK 不认识新种类
    expect(() =>
      db.exec(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
         VALUES ('j0', 'SYSTEM_BACKUP', 'RUNNING', 'SYSTEM', 'DATABASE', 't0', 'u1');`,
      ),
    ).toThrow(/CHECK/);

    expect(runMigrations(db).applied).toEqual(migrations.slice(2).map((m) => m.filename));
    const kept = db
      .prepare('SELECT kind, status, result_json FROM long_job WHERE id = ?')
      .get('j1');
    expect(kept).toEqual({
      kind: 'RUBRIC_COPILOT',
      status: 'SUCCEEDED',
      result_json: '{"ok":true}',
    });
    db.exec(
      `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
       VALUES ('j2', 'SYSTEM_BACKUP', 'RUNNING', 'SYSTEM', 'DATABASE', 't2', 'u1');`,
    );
    expect(() =>
      db.exec(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
         VALUES ('j3', 'SYSTEM_BACKUP', 'PAUSED', 'SYSTEM', 'X', 't3', 'u1');`,
      ),
    ).toThrow(/CHECK/);
    // 执行中唯一与外键仍在
    expect(() =>
      db.exec(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
         VALUES ('j4', 'SYSTEM_BACKUP', 'RUNNING', 'SYSTEM', 'DATABASE', 't4', 'u1');`,
      ),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db.exec(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
         VALUES ('j5', 'SYSTEM_BACKUP', 'SUCCEEDED', 'SYSTEM', 'DATABASE', 't5', 'nobody');`,
      ),
    ).toThrow(/FOREIGN KEY/);
    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'long_job'")
        .all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);
    expect(indexes).toEqual(
      expect.arrayContaining([
        'uq_long_job_running',
        'idx_long_job_creator',
        'idx_long_job_target',
        'idx_long_job_finished',
      ]),
    );
  });

  test('0006 人员角色：系统管理员迁为管理账号，业务管理员迁为角色，其余为人员', () => {
    const db = memoryDb();
    const upTo5 = migrations.slice(0, 5);
    expect(runMigrations(db, upTo5).applied).toEqual(upTo5.map((m) => m.filename));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code, platform_role, is_expert)
       VALUES ('sys', 'sys', 'x', '系统管理员', 'D', 'I', 'SYS_ADMIN', 1),
              ('biz', 'biz', 'x', '业务管理员', 'D', 'I', 'BIZ_ADMIN', 1),
              ('usr', 'usr', 'x', '人员', 'D', 'I', 'USER', 0);`,
    );
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    const rows = db
      .prepare(
        'SELECT id, account_kind, is_leader, is_biz_admin, is_expert FROM sys_user ORDER BY id',
      )
      .all();
    expect(rows).toEqual([
      { id: 'biz', account_kind: 'PERSON', is_leader: 0, is_biz_admin: 1, is_expert: 1 },
      { id: 'sys', account_kind: 'ADMIN', is_leader: 0, is_biz_admin: 0, is_expert: 0 },
      { id: 'usr', account_kind: 'PERSON', is_leader: 0, is_biz_admin: 0, is_expert: 0 },
    ]);
    const cols = (db.prepare('PRAGMA table_info(sys_user)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(cols).not.toContain('platform_role');
    expect(() => db.exec(`UPDATE sys_user SET account_kind = 'ROOT' WHERE id = 'usr';`)).toThrow(
      /CHECK/,
    );
  });
});
