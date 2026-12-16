import { describe, expect, test } from 'bun:test';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '../src/schema.ts';

/** v7.2 之前（patch 23 及更早）的相关表结构，原样摘自旧 schema.ts */
const OLD_DDL = `
    CREATE TABLE IF NOT EXISTS sys_user (
      id                    TEXT PRIMARY KEY,
      username              TEXT NOT NULL UNIQUE,
      password_hash         TEXT NOT NULL,
      display_name          TEXT NOT NULL,
      emp_no                TEXT,
      dept_code             TEXT NOT NULL,
      industry_code         TEXT NOT NULL,
      job_grade             TEXT,
      is_expert             INTEGER NOT NULL DEFAULT 0,
      platform_role         TEXT NOT NULL DEFAULT 'USER' CHECK (platform_role IN ('SYS_ADMIN', 'BIZ_ADMIN', 'USER')),
      status                TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until          TEXT,
      must_change_pwd       INTEGER NOT NULL DEFAULT 1,
      last_login_at         TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS stage_definition (
      stage_code            TEXT PRIMARY KEY,
      name                  TEXT NOT NULL,
      sort_order            INTEGER NOT NULL,
      is_active             INTEGER NOT NULL DEFAULT 1,
      revision              INTEGER NOT NULL DEFAULT 1,
      project_status_label  TEXT,
      updated_by            TEXT REFERENCES sys_user(id),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS rubric (
      id                    TEXT PRIMARY KEY,
      code                  TEXT NOT NULL,
      name                  TEXT NOT NULL,
      version               TEXT NOT NULL DEFAULT '1.0',
      status                TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
      source_type           TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source_type IN ('MANUAL', 'EXCEL_AI_COMPILED', 'CLONE')),
      source_meta_json      TEXT NOT NULL DEFAULT '{}',
      revision              INTEGER NOT NULL DEFAULT 1,
      schema_json           TEXT NOT NULL,
      sop_markdown          TEXT NOT NULL DEFAULT '',
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      published_by          TEXT REFERENCES sys_user(id),
      published_at          TEXT,
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (code, version)
    );
    CREATE TABLE IF NOT EXISTS review_kind (
      kind_code             TEXT PRIMARY KEY,
      name                  TEXT NOT NULL,
      stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
      default_rubric_id     TEXT REFERENCES rubric(id),
      default_retry_policy_json TEXT NOT NULL DEFAULT '{"allowRetry":true,"maxAttempts":3}',
      allow_late_join       INTEGER NOT NULL DEFAULT 0,
      sort_order            INTEGER NOT NULL DEFAULT 1,
      is_active             INTEGER NOT NULL DEFAULT 1,
      revision              INTEGER NOT NULL DEFAULT 1,
      updated_by            TEXT REFERENCES sys_user(id),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS review (
      id                    TEXT PRIMARY KEY,
      review_code           TEXT NOT NULL UNIQUE,
      title                 TEXT NOT NULL,
      kind_code             TEXT NOT NULL REFERENCES review_kind(kind_code),
      stage_code            TEXT NOT NULL REFERENCES stage_definition(stage_code),
      rubric_id             TEXT REFERENCES rubric(id),
      retry_policy_json     TEXT NOT NULL,
      materials_json        TEXT NOT NULL DEFAULT '[]',
      status                TEXT NOT NULL DEFAULT 'PLANNING' CHECK (status IN ('PLANNING', 'IN_PROGRESS', 'CLOSED')),
      dispatch_params_json  TEXT,
      created_by            TEXT NOT NULL REFERENCES sys_user(id),
      created_at            TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
    );
`;

/**
 * v7.3：旧库升级。评分体系的文字版本号在同一编码下按创建顺序重编为 1、2、3…，
 * 旧评分体系一律视为已完成（有发布时间取发布时间）；评审种类的默认评分体系改指编码；
 * review 补上修改与确认列；ID 不变，外键引用不受影响；重复执行无副作用。
 */
describe('v7.3 SQLite rubric version migration', () => {
  test('renumbers versions, completes old rubrics and keeps references', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(OLD_DDL);
    db.exec(`
      INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
        VALUES ('u1', 'u1', 'x', 'U', 'D', 'I');
      INSERT INTO stage_definition (stage_code, name, sort_order) VALUES ('S1', 's', 1);
      INSERT INTO rubric (id, code, name, version, status, schema_json, created_by, published_at, created_at)
        VALUES ('r1', 'RA', 'A', '1.0', 'PUBLISHED', '{}', 'u1', '2026-01-02', '2026-01-01'),
               ('r2', 'RA', 'A', '2.0', 'DRAFT', '{}', 'u1', NULL, '2026-02-01'),
               ('r3', 'RB', 'B', 'v1', 'ARCHIVED', '{}', 'u1', '2026-01-05', '2026-01-03');
      INSERT INTO review_kind (kind_code, name, stage_code, default_rubric_id)
        VALUES ('K1', 'k1', 'S1', 'r1'), ('K2', 'k2', 'S1', NULL);
      INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, retry_policy_json, created_by)
        VALUES ('rv1', 'RV1', 't', 'K1', 'S1', 'r2', '{}', 'u1');
    `);

    runMigrations(db);

    const rubrics = db
      .prepare('SELECT id, code, version, completed_at FROM rubric ORDER BY id')
      .all() as Array<{ id: string; code: string; version: number; completed_at: string | null }>;
    expect(rubrics.map((r) => [r.id, r.code, r.version])).toEqual([
      ['r1', 'RA', 1],
      ['r2', 'RA', 2],
      ['r3', 'RB', 1],
    ]);
    expect(rubrics[0]!.completed_at).toBe('2026-01-02');
    expect(rubrics.every((r) => r.completed_at)).toBe(true);
    const rubricCols = (
      db.prepare('PRAGMA table_info(rubric)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(rubricCols).not.toContain('status');
    expect(rubricCols).not.toContain('published_by');

    expect(
      db.prepare('SELECT kind_code, default_rubric_code FROM review_kind ORDER BY kind_code').all(),
    ).toEqual([
      { kind_code: 'K1', default_rubric_code: 'RA' },
      { kind_code: 'K2', default_rubric_code: null },
    ]);
    expect(
      db.prepare('SELECT rubric_id, rubric_owned, rubric_confirmed_revision FROM review').get(),
    ).toEqual({ rubric_id: 'r2', rubric_owned: 0, rubric_confirmed_revision: null });

    // 外键仍指向 rubric，库完整；中间表不残留
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    const reviewRefs = (
      db.prepare('PRAGMA foreign_key_list(review)').all() as Array<{ table: string }>
    ).map((r) => r.table);
    expect(reviewRefs).toContain('rubric');
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%_v73'").all(),
    ).toEqual([]);

    runMigrations(db);
    expect((db.prepare('SELECT COUNT(*) AS n FROM rubric').get() as { n: number }).n).toBe(3);
    db.close();
  });
});
