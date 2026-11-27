import { openDatabase, runMigrations } from '../../../db/src/schema.ts';
import { seedDatabase } from '../../../db/src/seed.ts';
import type { RepositoryContext } from '../../../domain/src/ports/repositories.ts';
import { createSqliteRepositoryContext } from './sqlite/sqlite-repositories.ts';

export type DbDriver = 'sqlite' | 'postgres';

export async function createRepositoryContext(opts?: {
  driver?: string;
  dbPath?: string;
}): Promise<RepositoryContext> {
  const driverRaw = (opts?.driver ?? process.env.DB_DRIVER ?? 'sqlite').trim().toLowerCase();

  if (driverRaw === 'sqlite') {
    const db = openDatabase(opts?.dbPath);
    runMigrations(db);
    await seedDatabase(db);
    return createSqliteRepositoryContext(db);
  }

  if (driverRaw === 'postgres') {
    throw new Error(
      'DB_DRIVER=postgres 将在 Phase 2（PostgreSQL 17 + Drizzle ORM 适配层）启用；当前 V0 请设置 DB_DRIVER=sqlite 或留空。',
    );
  }

  throw new Error(`不支持的 DB_DRIVER="${driverRaw}"，允许值为 sqlite 或 postgres`);
}
