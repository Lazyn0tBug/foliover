import fs from 'node:fs';
import path from 'pathe';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { withTransaction, type DbClient } from './connection.ts';

/**
 * SQLite 编号迁移：migrations/ 下的 NNNN_名称.sql 按编号执行，执行到的编号记在
 * PRAGMA user_version（0 表示一个都没执行）。每个文件与版本号的写入在同一个事务里。
 *
 * 没有版本号却已经有表的库，是改成编号迁移之前建的：补上缺的表与索引后，各表的列与外键
 * 与基线（0001）一致的记为 1，数据保留；不一致的不尝试升级，提示重建
 * （SQLite 只用于开发、测试与演示）。
 */

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const FILE_PATTERN = /^(\d{4})_[a-z0-9_]+\.sql$/;

export interface SqliteMigration {
  version: number;
  filename: string;
  sql: string;
}

export function loadSqliteMigrations(dir: string = MIGRATIONS_DIR): SqliteMigration[] {
  const migrations = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b))
    .map((filename) => {
      const match = FILE_PATTERN.exec(filename);
      if (!match) throw new Error(`SQLite 迁移文件名不合规（应为 NNNN_名称.sql）：${filename}`);
      return {
        version: Number(match[1]),
        filename,
        sql: fs.readFileSync(path.join(dir, filename), 'utf8'),
      };
    });
  migrations.forEach((m, index) => {
    if (m.version !== index + 1) {
      throw new Error(`SQLite 迁移编号必须从 0001 起连续：${m.filename} 应为第 ${index + 1} 个`);
    }
  });
  return migrations;
}

export function readSchemaVersion(db: DbClient): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

export function runMigrations(
  db: DbClient,
  migrations: readonly SqliteMigration[] = loadSqliteMigrations(),
): { applied: string[] } {
  let current = readSchemaVersion(db);
  const latest = migrations.length;
  if (current > latest) {
    throw new Error(
      `本地 SQLite 数据库的结构版本是 ${current}，比程序认识的 ${latest} 新：请改用对应版本的程序，或执行 bun run db:reset -- --yes 重建。`,
    );
  }
  if (current === 0 && hasUserTables(db)) {
    adoptUnversionedDatabase(db, migrations[0]);
    current = 1;
  }
  const applied: string[] = [];
  for (const migration of migrations.slice(current)) {
    runOneMigration(db, migration);
    applied.push(migration.filename);
  }
  return { applied };
}

/**
 * 文件第一行是这个标记的迁移，执行期间关闭外键检查：SQLite 重建被引用的表
 * （新建 → 复制 → 删除 → 改名）只能这样做，外键开着时删除旧表会先按外键删除或报错。
 * PRAGMA foreign_keys 在事务里改不了，所以在事务外关闭、结束后恢复；
 * 提交前用 PRAGMA foreign_key_check 检查全库，有任何不一致就整体撤回。
 */
export const FOREIGN_KEYS_OFF_MARK = '-- foliover:foreign-keys-off';

function runOneMigration(db: DbClient, migration: SqliteMigration): void {
  const keysOff = migration.sql.startsWith(FOREIGN_KEYS_OFF_MARK);
  const keysWereOn =
    keysOff &&
    (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys === 1;
  if (keysOff) db.exec('PRAGMA foreign_keys = OFF;');
  try {
    withTransaction(db, () => {
      db.exec(migration.sql);
      if (keysOff) assertForeignKeysConsistent(db, migration.filename);
      db.exec(`PRAGMA user_version = ${migration.version};`);
    });
  } finally {
    if (keysWereOn) db.exec('PRAGMA foreign_keys = ON;');
  }
}

function assertForeignKeysConsistent(db: DbClient, filename: string): void {
  const violations = db.prepare('PRAGMA foreign_key_check').all() as Array<{
    table: string;
    rowid: number | null;
    parent: string;
  }>;
  if (violations.length === 0) return;
  const shown = violations
    .slice(0, 5)
    .map((v) => `${v.table} 第 ${v.rowid ?? '?'} 行 → ${v.parent}`)
    .join('；');
  throw new Error(
    `SQLite 迁移 ${filename} 执行后有 ${violations.length} 处外键不一致（${shown}），已整体撤回`,
  );
}

function hasUserTables(db: DbClient): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .get(),
  );
}

/**
 * 没有版本号的旧库：在一个事务里执行基线（全是 IF NOT EXISTS，只补上缺的表、索引与触发器），
 * 再与新建的基线库逐表比对；一致就记为版本 1 并提交，不一致就回滚、提示重建。
 */
function adoptUnversionedDatabase(db: DbClient, baseline: SqliteMigration | undefined): void {
  if (!baseline) throw new Error('缺少 SQLite 基线迁移 0001');
  const reference = new DatabaseSync(':memory:');
  try {
    reference.exec(baseline.sql);
    const expected = describeStructure(reference);
    db.exec('BEGIN IMMEDIATE;');
    let differences: string[];
    try {
      db.exec(baseline.sql);
      differences = compareStructure(expected, describeStructure(db));
    } catch {
      // 基线在旧表上执行失败（例如索引用到旧表没有的列）：撤回后按原样比对，给出差异
      db.exec('ROLLBACK;');
      throw unversionedMismatch(compareStructure(expected, describeStructure(db)));
    }
    if (differences.length > 0) {
      db.exec('ROLLBACK;');
      throw unversionedMismatch(differences);
    }
    db.exec('PRAGMA user_version = 1;');
    db.exec('COMMIT;');
  } finally {
    reference.close();
  }
}

function unversionedMismatch(differences: string[]): Error {
  const shown = differences.slice(0, 5).join('；') || '基线无法在现有表上执行';
  const more = differences.length > 5 ? `等 ${differences.length} 处` : '';
  return new Error(
    `本地 SQLite 数据库没有迁移版本号，且结构与当前基线不一致（${shown}${more}）。` +
      '请执行 bun run db:reset -- --yes（或手动删除本地 SQLite 文件：默认 data/foliover.sqlite，或 DB_PATH 指向的文件）后重启，系统会按种子数据重建。',
  );
}

/** 一个库的结构：每张表的列、外键与索引，以及触发器名。只看 PRAGMA 能读出的部分，不比 CHECK 约束。 */
export interface SqliteStructure {
  tables: Map<string, string[]>;
  triggers: string[];
}

export function describeStructure(db: DbClient): SqliteStructure {
  const tables = new Map<string, string[]>();
  const names = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all() as Array<{ name: string }>;
  for (const { name } of names) {
    const quoted = `"${name.replace(/"/g, '""')}"`;
    const facts: string[] = [];
    for (const c of db.prepare(`PRAGMA table_info(${quoted})`).all() as Array<{
      name: string;
      type: string;
      notnull: number;
      dflt_value: string | null;
      pk: number;
    }>) {
      facts.push(
        `列 ${c.name} ${c.type}${c.notnull ? ' NOT NULL' : ''}` +
          `${c.dflt_value === null ? '' : ` DEFAULT ${c.dflt_value}`}${c.pk ? ` PK${c.pk}` : ''}`,
      );
    }
    for (const fk of db.prepare(`PRAGMA foreign_key_list(${quoted})`).all() as Array<{
      from: string;
      table: string;
      to: string | null;
      on_delete: string;
    }>) {
      facts.push(`外键 ${fk.from} → ${fk.table}(${fk.to ?? ''}) ON DELETE ${fk.on_delete}`);
    }
    for (const idx of db.prepare(`PRAGMA index_list(${quoted})`).all() as Array<{
      name: string;
      unique: number;
      origin: string;
      partial: number;
    }>) {
      const cols = (
        db.prepare(`PRAGMA index_info("${idx.name.replace(/"/g, '""')}")`).all() as Array<{
          name: string | null;
        }>
      ).map((c) => c.name ?? '(表达式)');
      // 主键与 UNIQUE 约束生成的自动索引名字由 SQLite 编号，只比内容
      const label = idx.origin === 'c' ? idx.name : `(${idx.origin})`;
      facts.push(
        `索引 ${label}${idx.unique ? ' UNIQUE' : ''}${idx.partial ? ' 部分' : ''} (${cols.join(', ')})`,
      );
    }
    tables.set(name, facts.sort());
  }
  const triggers = (
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
      .all() as Array<{
      name: string;
    }>
  ).map((t) => t.name);
  return { tables, triggers };
}

export function compareStructure(expected: SqliteStructure, actual: SqliteStructure): string[] {
  const differences: string[] = [];
  for (const [table, facts] of expected.tables) {
    const actualFacts = actual.tables.get(table);
    if (!actualFacts) {
      differences.push(`缺少表 ${table}`);
      continue;
    }
    for (const fact of facts) {
      if (!actualFacts.includes(fact)) differences.push(`${table} 缺少${fact}`);
    }
    for (const fact of actualFacts) {
      if (!facts.includes(fact)) differences.push(`${table} 多出${fact}`);
    }
  }
  for (const table of actual.tables.keys()) {
    if (!expected.tables.has(table)) differences.push(`多出表 ${table}`);
  }
  for (const trigger of expected.triggers) {
    if (!actual.triggers.includes(trigger)) differences.push(`缺少触发器 ${trigger}`);
  }
  for (const trigger of actual.triggers) {
    if (!expected.triggers.includes(trigger)) differences.push(`多出触发器 ${trigger}`);
  }
  return differences;
}
