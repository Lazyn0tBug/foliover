import 'dotenv/config';
import fs from 'node:fs';
import path from 'pathe';
import postgres from 'postgres';
import {
  buildColumnStructure,
  diffColumnStructure,
  type ColumnStructure,
} from '../packages/db/src/column-structure.ts';
import { readEnv } from '../packages/infrastructure/src/env.ts';

/**
 * PostgreSQL 列结构快照：packages/db/src/pg/structure-snapshot.json 记录每张表的列名与能否为空，
 * SQLite 的测试拿迁移后的库与它比对（packages/db/tests/column-parity.test.ts）。
 *
 * - `--write`：从 PostgreSQL 读出结构，写入快照。改了迁移后，对一个刚跑完全部迁移的库执行。
 * - `--check`：读出结构与快照比对，不一致就列出差异并以非零状态退出（持续集成在迁移后执行）。
 *
 * 连接取 `--pg <url>`，否则取 DATABASE_URL。
 * 用法：`bun run db:structure:write -- [--pg <url>]`、`bun run db:structure:check -- [--pg <url>]`
 */

// 与其他脚本一致：经 `bun run` 在仓库根目录执行
const SNAPSHOT_PATH = path.resolve(process.cwd(), 'packages/db/src/pg/structure-snapshot.json');

function parseArgs(argv: string[]): { mode: 'write' | 'check'; pgUrl: string } {
  let mode: 'write' | 'check' | null = null;
  let pgUrl = readEnv().DATABASE_URL ?? '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--write') mode = 'write';
    else if (arg === '--check') mode = 'check';
    else if (arg === '--pg' && argv[i + 1]) pgUrl = argv[++i]!;
  }
  if (!mode) throw new Error('请指定 --write（生成快照）或 --check（核对快照）');
  if (!pgUrl) throw new Error('缺少 PostgreSQL 连接串，请设置 DATABASE_URL 或传入 --pg <url>');
  return { mode, pgUrl };
}

async function readPgColumnStructure(pgUrl: string): Promise<ColumnStructure> {
  const sql = postgres(pgUrl, { max: 1 });
  try {
    const rows = await sql<{ table_name: string; column_name: string; is_nullable: string }[]>`
      SELECT c.table_name, c.column_name, c.is_nullable
        FROM information_schema.columns c
        JOIN information_schema.tables t
          ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'
    `;
    if (rows.length === 0) throw new Error('库里没有表：请先执行 bun run db:migrate');
    return buildColumnStructure(
      rows.map((r) => ({
        table: r.table_name,
        column: r.column_name,
        notNull: r.is_nullable === 'NO',
      })),
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function main(): Promise<void> {
  const { mode, pgUrl } = parseArgs(process.argv.slice(2));
  const actual = await readPgColumnStructure(pgUrl);
  const tableCount = Object.keys(actual).length;
  const columnCount = Object.values(actual).reduce((n, cols) => n + Object.keys(cols).length, 0);

  if (mode === 'write') {
    fs.writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(actual, null, 2)}\n`);
    console.log(`已写入 PostgreSQL 列结构快照：${tableCount} 张表、${columnCount} 列`);
    return;
  }

  const expected = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8')) as ColumnStructure;
  const differences = diffColumnStructure(expected, actual, {
    expected: '快照',
    actual: 'PostgreSQL',
  });
  if (differences.length > 0) {
    console.error('PostgreSQL 的列结构与快照不一致：');
    for (const d of differences) console.error(`  - ${d}`);
    console.error(
      '改了迁移就对一个刚迁移完的库执行 bun run db:structure:write，并一同修改 SQLite 迁移。',
    );
    process.exit(1);
  }
  console.log(`PostgreSQL 列结构与快照一致：${tableCount} 张表、${columnCount} 列`);
}

main().catch((err) => {
  console.error('pg-structure-snapshot failed:', err);
  process.exit(1);
});
