import fs from 'node:fs';
import path from 'pathe';
import { DatabaseSync } from 'node:sqlite';
import { readEnv } from '../../../infrastructure/src/env.ts';

export type DbClient = DatabaseSync;

export function openDatabase(dbPath?: string): DbClient {
  const target =
    dbPath ?? readEnv().DB_PATH ?? path.resolve(process.cwd(), 'data', 'foliover.sqlite');
  if (target !== ':memory:') {
    fs.mkdirSync(path.dirname(target), { recursive: true });
  }
  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  return db;
}

export function withTransaction<T>(db: DbClient, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback errors when already aborted
    }
    throw err;
  }
}
