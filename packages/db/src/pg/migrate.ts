import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { readEnv } from '../../../infrastructure/src/env.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

export async function runPgMigrations(sql: Sql): Promise<{ applied: string[]; skipped: string[] }> {
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS _foliover_migrations (
      filename    VARCHAR(255) PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const appliedRows = await sql<{ filename: string }[]>`SELECT filename FROM _foliover_migrations`;
  const alreadyApplied = new Set(appliedRows.map((r) => r.filename));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of files) {
    if (alreadyApplied.has(filename)) {
      skipped.push(filename);
      continue;
    }
    const ddl = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(ddl);
      await tx.unsafe(
        'INSERT INTO _foliover_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING',
        [filename],
      );
    });
    applied.push(filename);
  }

  return { applied, skipped };
}

async function main(): Promise<void> {
  const databaseUrl = readEnv().DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL 环境变量未设置，无法执行 PostgreSQL 迁移（参考 .env.example）');
  }

  const sql = postgres(databaseUrl, { max: 1 });
  try {
    const result = await runPgMigrations(sql);
    console.log(
      `PostgreSQL migrations completed: applied=[${result.applied.join(', ')}], skipped=[${result.skipped.join(', ')}]`,
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  main().catch((err) => {
    console.error('db:migrate failed:', err);
    process.exit(1);
  });
}
