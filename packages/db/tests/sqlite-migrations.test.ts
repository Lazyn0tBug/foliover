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
});
