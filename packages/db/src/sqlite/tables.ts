import type { DbClient } from './connection.ts';

/**
 * 由迁移写入固定行的表（五个环节）。两种库建好后就有同样的行，复制脚本不复制这些表，
 * 检查目标库是否为空时也跳过；逐表核对行数时照常核对。
 */
export const FIXED_ROW_TABLES: ReadonlySet<string> = new Set(['stage_definition']);

/**
 * 由迁移写入预设行、之后可以维护的表（评审模型）。检查目标库是否为空时跳过；
 * 复制时先清掉目标库里的预设行，再复制源库的全部行，维护过的内容照原样过去。
 */
export const PRESET_ROW_TABLES: ReadonlySet<string> = new Set(['review_model']);

/**
 * 库里的业务表，按外键排序：被引用的表在前（先建、先复制），表内自引用不计。
 * 没有先后关系的表按建表顺序排，结果稳定。迁移与复制脚本用它代替手写的表清单，
 * 加表只需写迁移文件；脚本若漏复制新表，会在逐表核对行数时报错。
 */
export function listTablesInForeignKeyOrder(db: DbClient): string[] {
  const tables = (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
      )
      .all() as Array<{ name: string }>
  ).map((t) => t.name);
  const known = new Set(tables);
  const dependsOn = new Map<string, Set<string>>();
  for (const table of tables) {
    const refs = db
      .prepare(`PRAGMA foreign_key_list("${table.replace(/"/g, '""')}")`)
      .all() as Array<{ table: string }>;
    dependsOn.set(
      table,
      new Set(refs.map((r) => r.table).filter((t) => t !== table && known.has(t))),
    );
  }
  const ordered: string[] = [];
  const placed = new Set<string>();
  while (ordered.length < tables.length) {
    const next = tables.find(
      (t) => !placed.has(t) && [...dependsOn.get(t)!].every((dep) => placed.has(dep)),
    );
    if (!next) {
      const rest = tables.filter((t) => !placed.has(t));
      throw new Error(`表之间的外键有循环，无法排序：${rest.join(', ')}`);
    }
    ordered.push(next);
    placed.add(next);
  }
  return ordered;
}
