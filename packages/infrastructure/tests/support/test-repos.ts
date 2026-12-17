import crypto from 'node:crypto';
import postgres from 'postgres';
import type { RepositoryContext } from '../../../domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../src/repositories/factory.ts';

/**
 * 测试统一用这里建仓储，同一套测试可以在两种数据库上跑。
 *
 * - 默认 SQLite：库文件放在 dbPath（调用方的临时目录）。
 * - 设了 TEST_DB_DRIVER=postgres 时用 PostgreSQL：TEST_PG_URL 指向一个有建库权限的连接
 *   （如 postgres://postgres@localhost:5432/postgres），每次调用新建一个空库，自动迁移并写种子数据，
 *   互不影响；调用方照常 repos.maintenance.close() 时连同这个库一起删除。dbPath 此时不用。
 *
 * 正式部署用 PostgreSQL，而两种数据库的仓储是分开手写的，只在 SQLite 上测会漏掉只在 PostgreSQL 上出现的问题
 * （例如 jsonb 的读写），所以持续集成两种都跑一遍。
 */
export type TestDbDriver = 'sqlite' | 'postgres';

/** PostgreSQL 模式下每个仓储对应的临时库连接，供需要直接查库的测试使用 */
const pgTestDatabaseUrls = new WeakMap<RepositoryContext, string>();

export function pgTestDatabaseUrl(repos: RepositoryContext): string {
  const url = pgTestDatabaseUrls.get(repos);
  if (!url) throw new Error('这个仓储不是用 PostgreSQL 临时库建的');
  return url;
}

export const testDbDriver: TestDbDriver =
  process.env.TEST_DB_DRIVER === 'postgres' ? 'postgres' : 'sqlite';

export async function createTestRepositoryContext(
  dbPath: string,
  options: { driver?: TestDbDriver } = {},
): Promise<RepositoryContext> {
  const driver = options.driver ?? testDbDriver;
  if (driver === 'sqlite') return createRepositoryContext({ driver: 'sqlite', dbPath });

  const serverUrl = process.env.TEST_PG_URL;
  if (!serverUrl) {
    throw new Error('用 PostgreSQL 跑测试需要 TEST_PG_URL（有建库权限的连接，参考 .env.example）');
  }
  // 库名只含小写字母、数字与下划线，可以直接写进 CREATE / DROP DATABASE
  const dbName = `foliover_test_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
  await withServer(serverUrl, (sql) => sql.unsafe(`CREATE DATABASE ${dbName}`));

  const url = new URL(serverUrl);
  url.pathname = `/${dbName}`;
  process.env.PG_AUTO_MIGRATE = 'true';
  const repos = await createRepositoryContext({ driver: 'postgres', databaseUrl: url.toString() });

  const closePool = repos.maintenance.close.bind(repos.maintenance);
  repos.maintenance.close = async () => {
    await closePool();
    await withServer(serverUrl, (sql) =>
      sql.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`),
    );
  };
  pgTestDatabaseUrls.set(repos, url.toString());
  return repos;
}

async function withServer(
  serverUrl: string,
  fn: (sql: postgres.Sql) => Promise<unknown>,
): Promise<void> {
  const sql = postgres(serverUrl, { max: 1, onnotice: () => {} });
  try {
    await fn(sql);
  } finally {
    await sql.end();
  }
}
