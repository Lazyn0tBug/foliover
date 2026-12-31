import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'pathe';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../src/sqlite/migrate.ts';
import { DEFERRED_FOREIGN_KEYS, listTablesInForeignKeyOrder } from '../src/sqlite/tables.ts';

function migratedDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  runMigrations(db);
  return db;
}

describe('复制脚本用的表清单', () => {
  test('包含全部业务表，被引用的表排在引用它的表前面', () => {
    const db = migratedDb();
    const tables = listTablesInForeignKeyOrder(db);
    expect(tables).toHaveLength(54);
    expect(new Set(tables).size).toBe(tables.length);
    for (const [position, table] of tables.entries()) {
      const refs = db.prepare(`PRAGMA foreign_key_list(${table})`).all() as Array<{
        table: string;
        from: string;
      }>;
      for (const ref of refs) {
        if (ref.table === table) continue;
        if (DEFERRED_FOREIGN_KEYS.some((d) => d.table === table && d.column === ref.from)) continue;
        expect(tables.indexOf(ref.table)).toBeLessThan(position);
      }
    }
    // 评审项（review_item）引用评审（review），所以排在评审之后
    expect(tables.indexOf('review')).toBeLessThan(tables.indexOf('review_item'));
    // 评审引用评审种类（任务模板），任务模板的默认评分模型在复制时补写
    expect(tables.indexOf('task_template')).toBeLessThan(tables.indexOf('review'));
    // 资料引用项目与材料名录
    expect(tables.indexOf('project')).toBeLessThan(tables.indexOf('material'));
    expect(tables.indexOf('material_kind')).toBeLessThan(tables.indexOf('material'));
  });

  test('每张表在 PostgreSQL 迁移里都有建表语句，已删的旧表两边都没有', () => {
    const migrationsDir = path.resolve(import.meta.dir, '../src/pg/migrations');
    const pgSql = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8'))
      .join('\n');
    const tables = listTablesInForeignKeyOrder(migratedDb());
    for (const table of tables) {
      expect(
        pgSql.includes(`CREATE TABLE IF NOT EXISTS ${table}`) ||
          pgSql.includes(`RENAME TO ${table}`),
      ).toBe(true);
    }
    for (const removed of [
      'capability_asset',
      'entity_link',
      'review_submission_item',
      'confirmation',
      'activity',
      'review_activity_spec',
    ]) {
      expect(tables).not.toContain(removed);
    }
  });

  test('没有先后关系的表按建表顺序排；表内自引用不影响排序', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE b (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES b(id), a_id TEXT REFERENCES a(id));
      CREATE TABLE c (id TEXT PRIMARY KEY);
      CREATE TABLE a (id TEXT PRIMARY KEY);
    `);
    expect(listTablesInForeignKeyOrder(db)).toEqual(['c', 'a', 'b']);
  });

  test('外键有循环时报错', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE a (id TEXT PRIMARY KEY, b_id TEXT REFERENCES b(id));
      CREATE TABLE b (id TEXT PRIMARY KEY, a_id TEXT REFERENCES a(id));
    `);
    expect(() => listTablesInForeignKeyOrder(db)).toThrow(/外键有循环/);
  });
});
