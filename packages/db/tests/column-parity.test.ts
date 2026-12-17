import { describe, expect, test } from 'bun:test';
import { DatabaseSync } from 'node:sqlite';
import {
  buildColumnStructure,
  diffColumnStructure,
  readSqliteColumnStructure,
  type ColumnStructure,
} from '../src/column-structure.ts';
import { runMigrations } from '../src/sqlite/migrate.ts';
import pgSnapshot from '../src/pg/structure-snapshot.json';

const labels = { expected: 'PostgreSQL 快照', actual: 'SQLite' };

describe('SQLite 与 PostgreSQL 的列结构', () => {
  test('迁移后的 SQLite 与 PostgreSQL 快照逐表逐列一致（列名与能否为空）', () => {
    const db = new DatabaseSync(':memory:');
    runMigrations(db);
    const differences = diffColumnStructure(
      pgSnapshot as ColumnStructure,
      readSqliteColumnStructure(db),
      labels,
    );
    // 不一致时：两边的迁移都要改；PostgreSQL 改完后执行 bun run db:structure:write 更新快照
    expect(differences).toEqual([]);
  });

  test('主键列在 SQLite 里也算不能为空；迁移记录表不参与比对', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, note TEXT, n INTEGER NOT NULL);');
    db.exec('CREATE TABLE _foliover_migrations (filename TEXT);');
    expect(readSqliteColumnStructure(db)).toEqual({
      t: { id: 'NOT NULL', n: 'NOT NULL', note: 'NULL' },
    });
  });

  test('缺表、缺列、多列、多表与能否为空不同都会列出', () => {
    const expected: ColumnStructure = buildColumnStructure([
      { table: 'a', column: 'id', notNull: true },
      { table: 'a', column: 'name', notNull: true },
      { table: 'b', column: 'id', notNull: true },
    ]);
    const actual: ColumnStructure = buildColumnStructure([
      { table: 'a', column: 'id', notNull: true },
      { table: 'a', column: 'name', notNull: false },
      { table: 'a', column: 'extra', notNull: false },
      { table: 'c', column: 'id', notNull: true },
    ]);
    expect(diffColumnStructure(expected, actual, labels)).toEqual([
      'a.name 能否为空不一致：PostgreSQL 快照 NOT NULL，SQLite NULL',
      'SQLite 多出列 a.extra',
      'SQLite 缺少表 b',
      'SQLite 多出表 c',
    ]);
  });
});
