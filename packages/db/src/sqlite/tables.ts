import type { DbClient } from './connection.ts';

/**
 * 由迁移写入固定行的表（五个环节）。两种库建好后就有同样的行，复制脚本不复制这些表，
 * 检查目标库是否为空时也跳过；逐表核对行数时照常核对。
 */
export const FIXED_ROW_TABLES: ReadonlySet<string> = new Set(['stage_definition']);

/**
 * 由迁移写入预设行、之后可以维护的表（任务模板、材料集与材料名录、元任务模板、通用流程、评审模型）。
 * 检查目标库是否为空时跳过；
 * 复制时先清掉目标库里的预设行（按这里的顺序，引用者在前），再复制源库的全部行，
 * 维护过的内容照原样过去。
 */
export const PRESET_ROW_TABLES: ReadonlySet<string> = new Set([
  'task_template',
  'material_set_entry',
  'material_set',
  'material_kind',
  'meta_task_template',
  'common_flow',
  'review_model',
]);

/** 任务模板按上下级排好：上级在前，复制时自引用的外键不会落空。 */
export function parentsFirst<T extends { code: string; parent_code?: string | null }>(
  rows: readonly T[],
): T[] {
  return parentsFirstBy(
    rows,
    (r) => r.code,
    (r) => r.parent_code ?? null,
  );
}

/** 按任意的键与上级键排好：上级在前（任务模板按编码，项目集的任务按编号）。 */
export function parentsFirstBy<T>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  parentOf: (row: T) => string | null,
): T[] {
  const placed = new Set<string>();
  const out: T[] = [];
  let rest = [...rows];
  while (rest.length > 0) {
    const ready = rest.filter((r) => {
      const parent = parentOf(r);
      return !parent || placed.has(parent);
    });
    // 上级不在表里的（坏数据）也照样放进去，由外键检查报错
    const batch = ready.length > 0 ? ready : rest;
    for (const r of batch) {
      placed.add(keyOf(r));
      out.push(r);
    }
    rest = rest.filter((r) => !batch.includes(r));
  }
  return out;
}

/**
 * 排序时不计的外键：它们与别的外键合起来成环（任务模板 → 默认评分模型 → 绑定的评审 →
 * 评审种类即任务模板）。复制脚本先把这些列留空写入，等被引用的表写完再补上。
 */
export const DEFERRED_FOREIGN_KEYS: ReadonlyArray<{ table: string; column: string }> = [
  { table: 'task_template', column: 'default_rubric_id' },
];

/**
 * 库里的业务表，按外键排序：被引用的表在前（先建、先复制），表内自引用与上面列出的外键不计。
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
      .all() as Array<{ table: string; from: string }>;
    const deferred = (r: { from: string }) =>
      DEFERRED_FOREIGN_KEYS.some((d) => d.table === table && d.column === r.from);
    dependsOn.set(
      table,
      new Set(
        refs
          .filter((r) => !deferred(r))
          .map((r) => r.table)
          .filter((t) => t !== table && known.has(t)),
      ),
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
