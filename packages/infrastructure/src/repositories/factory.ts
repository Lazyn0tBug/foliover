import postgres from 'postgres';
import { runPgMigrations } from '../../../db/src/pg/migrate.ts';
import { seedPgDatabase } from '../../../db/src/pg/seed.ts';
import { openDatabase } from '../../../db/src/sqlite/connection.ts';
import { runMigrations } from '../../../db/src/sqlite/migrate.ts';
import { seedDatabase } from '../../../db/src/seed.ts';
import type { RepositoryContext } from '../../../domain/src/ports/repository-context.ts';
import { assertMasterKeyConfigured } from '../security.ts';
import { createPgRepositoryContext } from './pg/pg-repositories.ts';
import { createSqliteRepositoryContext } from './sqlite/sqlite-repositories.ts';
import { readEnv } from '../env.ts';

export type DbDriver = 'sqlite' | 'postgres';

export async function createRepositoryContext(opts?: {
  driver?: string;
  dbPath?: string;
  databaseUrl?: string;
}): Promise<RepositoryContext> {
  const env = readEnv();
  const driverRaw = (opts?.driver ?? env.DB_DRIVER).trim().toLowerCase();
  assertMasterKeyConfigured({ driver: driverRaw });

  if (driverRaw === 'sqlite') {
    const db = openDatabase(opts?.dbPath);
    runMigrations(db);
    await seedDatabase(db);
    return createSqliteRepositoryContext(db);
  }

  if (driverRaw === 'postgres') {
    const databaseUrl = opts?.databaseUrl ?? env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('DB_DRIVER=postgres 需要配置 DATABASE_URL（参考 .env.example）');
    }
    const maxPool = env.PG_POOL_MAX;
    const sql = postgres(databaseUrl, { max: maxPool });
    if (env.PG_AUTO_MIGRATE) {
      await runPgMigrations(sql);
      await seedPgDatabase(sql);
    }
    return createPgRepositoryContext(sql, databaseUrl);
  }

  throw new Error(`不支持的 DB_DRIVER="${driverRaw}"，允许值为 sqlite 或 postgres`);
}
