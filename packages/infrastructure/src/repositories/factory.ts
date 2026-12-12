import postgres from 'postgres';
import { runPgMigrations } from '../../../db/src/pg/migrate.ts';
import { seedPgDatabase } from '../../../db/src/pg/seed.ts';
import { openDatabase, runMigrations } from '../../../db/src/schema.ts';
import { seedDatabase } from '../../../db/src/seed.ts';
import type { V5RepositoryContext } from '../../../domain/src/ports/v5-repositories.ts';
import { assertMasterKeyConfigured } from '../security.ts';
import { createPgV5RepositoryContext } from './pg/pg-repositories.ts';
import { createSqliteV5RepositoryContext } from './sqlite/sqlite-repositories.ts';

export type DbDriver = 'sqlite' | 'postgres';

export async function createRepositoryContext(opts?: {
  driver?: string;
  dbPath?: string;
  databaseUrl?: string;
}): Promise<V5RepositoryContext> {
  const driverRaw = (opts?.driver ?? process.env.DB_DRIVER ?? 'sqlite').trim().toLowerCase();
  assertMasterKeyConfigured({ driver: driverRaw });

  if (driverRaw === 'sqlite') {
    const db = openDatabase(opts?.dbPath);
    runMigrations(db);
    await seedDatabase(db);
    return createSqliteV5RepositoryContext(db);
  }

  if (driverRaw === 'postgres') {
    const databaseUrl = opts?.databaseUrl ?? process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('DB_DRIVER=postgres 需要配置 DATABASE_URL（参考 .env.example）');
    }
    const maxPool = Math.max(1, Number(process.env.PG_POOL_MAX ?? 15) || 15);
    const sql = postgres(databaseUrl, { max: maxPool });
    if (process.env.PG_AUTO_MIGRATE === 'true') {
      await runPgMigrations(sql);
      await seedPgDatabase(sql);
    }
    return createPgV5RepositoryContext(sql, databaseUrl);
  }

  throw new Error(`不支持的 DB_DRIVER="${driverRaw}"，允许值为 sqlite 或 postgres`);
}
