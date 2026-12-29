import { describe, expect, test } from 'bun:test';
import { DatabaseSync } from 'node:sqlite';
import { loadSqliteMigrations, runMigrations } from '../src/sqlite/migrate.ts';
import {
  EXPECTED_BASELINES,
  L,
  MIGRATED_BASELINES_SQL,
  legacyRubricFixtureSql,
  maskGeneratedIds,
  toMigratedBaseline,
} from './support/legacy-rubric-fixture.ts';

const migrations = loadSqliteMigrations();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** 执行到基线迁移之前（0004），写入旧数据，再执行基线迁移 */
function migratedLegacyDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const before = migrations.findIndex((m) => m.filename === '0005_rubric_baseline.sql');
  runMigrations(db, migrations.slice(0, before));
  for (const sql of legacyRubricFixtureSql()) db.exec(sql);
  runMigrations(db, migrations);
  return db;
}

describe('SQLite 迁移 0005：评分模型基线', () => {
  test('每个版本成为一份基线：共用拆分、未用版本、全部被用与导入绑定各按规则', () => {
    const db = migratedLegacyDb();
    const rows = (db.prepare(MIGRATED_BASELINES_SQL).all() as Record<string, unknown>[]).map(
      toMigratedBaseline,
    );
    expect(maskGeneratedIds(rows)).toEqual(EXPECTED_BASELINES);
    for (const r of rows) expect(r.id).toMatch(UUID);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys).toBe(
      1,
    );
  });

  test('评分模型一个编码一个，多余的未用版本另成模型；导入建立的模型绑定筹备中的评审', () => {
    const db = migratedLegacyDb();
    const models = db
      .prepare('SELECT code, name, bound_review_id FROM rubric ORDER BY code')
      .all() as Array<{ code: string; name: string; bound_review_id: string | null }>;
    expect(models).toEqual([
      { code: 'A', name: 'A模型', bound_review_id: null },
      { code: 'B', name: 'B模型', bound_review_id: null },
      { code: 'B-v1', name: 'B模型（原 v1）', bound_review_id: null },
      { code: 'C', name: 'C模型', bound_review_id: L.r5 },
    ]);
  });

  test('共用版本拆分后，后来的评审的评审项与执行节点改指自己那份；产生它的评审不变', () => {
    const db = migratedLegacyDb();
    const r2Baseline = (
      db
        .prepare("SELECT id FROM rubric_baseline WHERE review_id = ? AND kind = 'REVIEW'")
        .get(L.r2) as { id: string }
    ).id;
    const refs = (table: string, key: string, id: string) =>
      (
        db.prepare(`SELECT rubric_baseline_id AS ref FROM ${table} WHERE ${key} = ?`).get(id) as {
          ref: string;
        }
      ).ref;
    expect(refs('review_activity_spec', 'activity_id', L.act1)).toBe(L.a1);
    expect(refs('review_execution', 'id', L.exec1)).toBe(L.a1);
    expect(refs('review_activity_spec', 'activity_id', L.act2)).toBe(r2Baseline);
    expect(refs('review_execution', 'id', L.exec2)).toBe(r2Baseline);
  });

  test('评审去掉了版本、确认与修改锁列；评审与项目等其他数据不变', () => {
    const db = migratedLegacyDb();
    const columns = (db.prepare('PRAGMA table_info(review)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(columns.filter((c) => c.startsWith('rubric'))).toEqual([]);
    // 旧的六个评审都在（之后的迁移另为还没有评审的评审任务建了评审）
    const legacyIds = [L.r1, L.r2, L.r3, L.r4, L.r5, L.r6];
    expect(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM review WHERE id IN (${legacyIds.map(() => '?').join(', ')})`,
          )
          .get(...legacyIds) as { n: number }
      ).n,
    ).toBe(6);
    expect(
      (
        db.prepare('SELECT review_id FROM activity WHERE id = ?').get(L.act2) as {
          review_id: string;
        }
      ).review_id,
    ).toBe(L.r2);
  });
});
