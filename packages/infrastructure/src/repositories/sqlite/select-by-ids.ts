import type { DbClient } from '../../../../db/src/sqlite/connection.ts';

/**
 * SQLite 单条语句的绑定参数有上限（编译选项 SQLITE_MAX_VARIABLE_NUMBER），
 * 批量 IN 查询按块执行再合并，块大小远低于常见上限。
 */
export const IN_CHUNK_SIZE = 500;

export function selectByIds(
  db: DbClient,
  ids: readonly string[],
  buildSql: (placeholders: string) => string,
): Array<Record<string, any>> {
  const unique = [...new Set(ids)];
  const rows: Array<Record<string, any>> = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK_SIZE) {
    const chunk = unique.slice(i, i + IN_CHUNK_SIZE);
    const sql = buildSql(chunk.map(() => '?').join(', '));
    rows.push(...(db.prepare(sql).all(...chunk) as Array<Record<string, any>>));
  }
  return rows;
}
