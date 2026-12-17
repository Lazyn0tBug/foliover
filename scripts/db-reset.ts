import 'dotenv/config';
import { ensureDir, removeIfExists } from '../packages/infrastructure/src/paths.ts';
import path from 'pathe';
import postgres from 'postgres';
import { runPgMigrations } from '../packages/db/src/pg/migrate.ts';
import { seedPgDatabase } from '../packages/db/src/pg/seed.ts';
import { openDatabase } from '../packages/db/src/sqlite/connection.ts';
import { runMigrations } from '../packages/db/src/sqlite/migrate.ts';
import { seedDatabase } from '../packages/db/src/seed.ts';
import { readEnv } from '../packages/infrastructure/src/env.ts';

/**
 * 重置开发数据库：清空后按迁移与种子数据重建。
 *
 * - SQLite：删除库文件（连同 -wal / -shm / -journal），重新建表并灌种子。
 * - PostgreSQL：删除并重建 public schema，执行全部迁移并灌种子。
 *
 * 会清掉库里的全部数据，因此必须显式传 `--yes`；`NODE_ENV=production` 时拒绝执行。
 * 用法：`bun run db:reset -- --yes [--driver sqlite|postgres] [--sqlite <path>] [--pg <url>]`
 */

type Driver = 'sqlite' | 'postgres';

interface ResetArgs {
  driver: Driver;
  sqlitePath: string;
  pgUrl: string;
  confirmed: boolean;
}

function parseArgs(argv: string[]): ResetArgs {
  const env = readEnv();
  let driverRaw = (env.DB_DRIVER ?? 'sqlite').trim().toLowerCase();
  let sqlitePath = env.DB_PATH ?? path.resolve(process.cwd(), 'data', 'foliover.sqlite');
  let pgUrl = env.DATABASE_URL ?? '';
  let confirmed = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--yes') confirmed = true;
    else if (arg === '--driver' && argv[i + 1]) driverRaw = argv[++i].trim().toLowerCase();
    else if (arg === '--sqlite' && argv[i + 1]) sqlitePath = path.resolve(argv[++i]);
    else if (arg === '--pg' && argv[i + 1]) pgUrl = argv[++i];
    else throw new Error(`无法识别的参数：${arg}`);
  }

  if (driverRaw !== 'sqlite' && driverRaw !== 'postgres') {
    throw new Error(`--driver 只能是 sqlite 或 postgres，收到：${driverRaw}`);
  }
  return { driver: driverRaw, sqlitePath, pgUrl, confirmed };
}

/** 隐去连接串中的密码，只用于输出提示。 */
function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = '***';
    return u.toString();
  } catch {
    return '(无法解析的连接串)';
  }
}

async function resetSqlite(sqlitePath: string): Promise<void> {
  // 主库文件及 SQLite 的 WAL / 共享内存 / 回滚日志旁文件
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    removeIfExists(sqlitePath + suffix);
  }
  ensureDir(path.dirname(sqlitePath));
  const db = openDatabase(sqlitePath);
  try {
    runMigrations(db);
    await seedDatabase(db);
  } finally {
    db.close();
  }
  console.log(`SQLite 数据库已重置并按种子数据重建：${sqlitePath}`);
}

async function resetPostgres(pgUrl: string): Promise<void> {
  if (!pgUrl) {
    throw new Error('缺少 PostgreSQL 连接串，请设置 DATABASE_URL 或传入 --pg <url>');
  }
  const sql = postgres(pgUrl, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    const { applied } = await runPgMigrations(sql);
    await seedPgDatabase(sql);
    console.log(
      `PostgreSQL 数据库已重置（${redactUrl(pgUrl)}）：执行迁移 ${applied.length} 个并灌入种子数据。`,
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function main(): Promise<void> {
  if ((process.env.NODE_ENV ?? '').toLowerCase() === 'production') {
    throw new Error('NODE_ENV=production 时禁止重置数据库');
  }
  const args = parseArgs(process.argv.slice(2));
  const target = args.driver === 'sqlite' ? args.sqlitePath : redactUrl(args.pgUrl);

  if (!args.confirmed) {
    console.error(
      `将清空 ${args.driver} 数据库（${target}）的全部数据并按种子重建。确认请加 --yes：\n  bun run db:reset -- --yes`,
    );
    process.exit(1);
  }

  if (args.driver === 'sqlite') await resetSqlite(args.sqlitePath);
  else await resetPostgres(args.pgUrl);
}

main().catch((err) => {
  console.error('db:reset failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
