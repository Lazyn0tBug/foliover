import type { DbClient } from './sqlite/connection.ts';

/**
 * 两种数据库的列结构，只比列名与能否为空：类型按各自方言写（TEXT 对 uuid、INTEGER 对 boolean
 * 等），不做对照。PostgreSQL 一侧存成快照文件 pg/structure-snapshot.json（由
 * scripts/pg-structure-snapshot.ts 从真库生成与核对），SQLite 一侧在测试里从迁移后的库读出。
 */
export type Nullability = 'NOT NULL' | 'NULL';
export type ColumnStructure = Record<string, Record<string, Nullability>>;

/** 迁移记录表不是业务结构，两边都不比 */
const IGNORED_TABLES = new Set(['_foliover_migrations']);

export function buildColumnStructure(
  rows: Iterable<{ table: string; column: string; notNull: boolean }>,
): ColumnStructure {
  const grouped = new Map<string, Map<string, Nullability>>();
  for (const row of rows) {
    if (IGNORED_TABLES.has(row.table)) continue;
    const columns = grouped.get(row.table) ?? new Map<string, Nullability>();
    columns.set(row.column, row.notNull ? 'NOT NULL' : 'NULL');
    grouped.set(row.table, columns);
  }
  const structure: ColumnStructure = {};
  for (const table of [...grouped.keys()].sort()) {
    const columns = grouped.get(table)!;
    structure[table] = Object.fromEntries(
      [...columns.keys()].sort().map((column) => [column, columns.get(column)!]),
    );
  }
  return structure;
}

/**
 * SQLite 的列结构。非整数主键列在 SQLite 里允许为空（历史兼容），但主键在 PostgreSQL 里
 * 一定不能为空，所以主键列按 NOT NULL 算。
 */
export function readSqliteColumnStructure(db: DbClient): ColumnStructure {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as Array<{ name: string }>;
  const rows: Array<{ table: string; column: string; notNull: boolean }> = [];
  for (const { name } of tables) {
    const columns = db.prepare(`PRAGMA table_info("${name.replace(/"/g, '""')}")`).all() as Array<{
      name: string;
      notnull: number;
      pk: number;
    }>;
    for (const c of columns) {
      rows.push({ table: name, column: c.name, notNull: c.notnull === 1 || c.pk > 0 });
    }
  }
  return buildColumnStructure(rows);
}

/** 以 expected 为准列出 actual 的差异；没有差异时返回空数组 */
export function diffColumnStructure(
  expected: ColumnStructure,
  actual: ColumnStructure,
  labels: { expected: string; actual: string },
): string[] {
  const differences: string[] = [];
  for (const [table, columns] of Object.entries(expected)) {
    const actualColumns = actual[table];
    if (!actualColumns) {
      differences.push(`${labels.actual} 缺少表 ${table}`);
      continue;
    }
    for (const [column, nullability] of Object.entries(columns)) {
      const actualNullability = actualColumns[column];
      if (!actualNullability) {
        differences.push(`${labels.actual} 缺少列 ${table}.${column}`);
      } else if (actualNullability !== nullability) {
        differences.push(
          `${table}.${column} 能否为空不一致：${labels.expected} ${nullability}，${labels.actual} ${actualNullability}`,
        );
      }
    }
    for (const column of Object.keys(actualColumns)) {
      if (!(column in columns)) differences.push(`${labels.actual} 多出列 ${table}.${column}`);
    }
  }
  for (const table of Object.keys(actual)) {
    if (!(table in expected)) differences.push(`${labels.actual} 多出表 ${table}`);
  }
  return differences;
}
