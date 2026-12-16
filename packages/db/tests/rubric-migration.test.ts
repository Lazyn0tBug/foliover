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
 * v7.3：旧库升级。评分模型的文字版本号在同一编码下按创建顺序重编为 1、2、3…，
 * 旧评分模型一律视为已完成（有发布时间取发布时间）；评审种类的默认评分模型改指编码；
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

    // v7.4 紧接着执行：种类不再带默认值，评审不再有确认修订号与再评约定
    const kindCols = (
      db.prepare('PRAGMA table_info(review_kind)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(kindCols).not.toContain('default_rubric_code');
    expect(kindCols).not.toContain('default_retry_policy_json');
    expect(db.prepare('SELECT kind_code FROM review_kind ORDER BY kind_code').all()).toEqual([
      { kind_code: 'K1' },
      { kind_code: 'K2' },
    ]);
    expect(
      db
        .prepare(
          'SELECT rubric_id, rubric_owned, derived_from_review_id, rubric_lock_user_id FROM review',
        )
        .get(),
    ).toEqual({
      rubric_id: 'r2',
      rubric_owned: 0,
      derived_from_review_id: null,
      rubric_lock_user_id: null,
    });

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

/** v7.3（patch 24）的相关表结构：rubric 有 revision，种类有默认值，评审有再评约定。 */
const V73_DDL = `
    CREATE TABLE sys_user (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL, emp_no TEXT, dept_code TEXT NOT NULL, industry_code TEXT NOT NULL,
      job_grade TEXT, is_expert INTEGER NOT NULL DEFAULT 0,
      platform_role TEXT NOT NULL DEFAULT 'USER', status TEXT NOT NULL DEFAULT 'ACTIVE',
      failed_login_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT,
      must_change_pwd INTEGER NOT NULL DEFAULT 1, last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE stage_definition (
      stage_code TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 1,
      project_status_label TEXT, updated_by TEXT REFERENCES sys_user(id),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE rubric (
      id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1, completed_at TEXT,
      source_type TEXT NOT NULL DEFAULT 'MANUAL', source_meta_json TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 1, schema_json TEXT NOT NULL,
      sop_markdown TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL REFERENCES sys_user(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (code, version)
    );
    CREATE TABLE review_kind (
      kind_code TEXT PRIMARY KEY, name TEXT NOT NULL,
      stage_code TEXT NOT NULL REFERENCES stage_definition(stage_code),
      default_rubric_code TEXT,
      default_retry_policy_json TEXT NOT NULL DEFAULT '{"allowRetry":true,"maxAttempts":3}',
      allow_late_join INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT REFERENCES sys_user(id), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE review (
      id TEXT PRIMARY KEY, review_code TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
      kind_code TEXT NOT NULL REFERENCES review_kind(kind_code),
      stage_code TEXT NOT NULL REFERENCES stage_definition(stage_code),
      rubric_id TEXT REFERENCES rubric(id), rubric_owned INTEGER NOT NULL DEFAULT 0,
      rubric_confirmed_by TEXT REFERENCES sys_user(id), rubric_confirmed_at TEXT,
      rubric_confirmed_revision INTEGER, retry_policy_json TEXT NOT NULL,
      materials_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'PLANNING',
      dispatch_params_json TEXT, created_by TEXT NOT NULL REFERENCES sys_user(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
`;

const retryRubric = (policy: object) =>
  JSON.stringify({ schemaVersion: '3.0', defaultRetryPolicy: policy });

/**
 * v7.4：旧库升级。评审增加派生来源与修改锁两列；所有评审（含已开评与已关闭）的评审项，
 * 再评规则改取所用版本（评审项自己的版本，没有则取评审的版本），与原设定不同的写一条审计；
 * 删除 rubric.revision、评审的确认修订号与再评约定、种类的两项默认值；新建评审编号计数表。
 */
describe('v7.4 SQLite migration', () => {
  test('drops the old columns and adds the derive/lock columns and the code counter', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(V73_DDL);
    db.exec(`
      INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
        VALUES ('u1', 'u1', 'x', 'U', 'D', 'I');
      INSERT INTO stage_definition (stage_code, name, sort_order) VALUES ('S1', 's', 1);
      INSERT INTO rubric (id, code, name, version, completed_at, schema_json, created_by)
        VALUES ('r1', 'RA', 'A', 1, '2026-01-01', '${retryRubric({ allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] })}', 'u1'),
               ('r2', 'RB', 'B', 1, '2026-01-01', '${retryRubric({ allowRetry: false, maxAttempts: null, attemptScoreCaps: [] })}', 'u1');
      INSERT INTO review_kind (kind_code, name, stage_code, default_rubric_code)
        VALUES ('K1', 'k1', 'S1', 'RA');
      INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, retry_policy_json, status, created_by)
        VALUES ('rv1', 'RV-2026-003', 't', 'K1', 'S1', 'r1', '{"allowRetry":true,"maxAttempts":3}', 'CLOSED', 'u1');
    `);
    runMigrations(db);
    const cols = (t: string) =>
      (db.prepare(`PRAGMA table_info(${t})`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols('rubric')).not.toContain('revision');
    expect(cols('review')).not.toContain('retry_policy_json');
    expect(cols('review')).not.toContain('rubric_confirmed_revision');
    expect(cols('review')).toContain('derived_from_review_id');
    expect(cols('review')).toContain('rubric_lock_user_id');
    expect(cols('review')).toContain('rubric_lock_expires_at');
    expect(cols('review_kind')).not.toContain('default_rubric_code');
    expect(cols('review_kind')).not.toContain('default_retry_policy_json');
    expect(db.prepare('SELECT * FROM review_code_seq').all()).toEqual([]);
    db.close();
  });

  test('item retry rules follow the version the item uses; only changed rows get an audit', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(V73_DDL);
    db.exec(`
      INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
        VALUES ('u1', 'u1', 'x', 'U', 'D', 'I');
      INSERT INTO stage_definition (stage_code, name, sort_order) VALUES ('S1', 's', 1);
      INSERT INTO rubric (id, code, name, version, completed_at, schema_json, created_by)
        VALUES ('r1', 'RA', 'A', 1, '2026-01-01', '${retryRubric({ allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] })}', 'u1'),
               ('r2', 'RB', 'B', 1, '2026-01-01', '${retryRubric({ allowRetry: false, maxAttempts: null, attemptScoreCaps: [] })}', 'u1');
      INSERT INTO review_kind (kind_code, name, stage_code) VALUES ('K1', 'k1', 'S1');
      INSERT INTO review (id, review_code, title, kind_code, stage_code, rubric_id, retry_policy_json, status, created_by)
        VALUES ('rv1', 'RV-2026-003', 't', 'K1', 'S1', 'r1', '{"allowRetry":true,"maxAttempts":3}', 'IN_PROGRESS', 'u1');
      CREATE TABLE project (
        id TEXT PRIMARY KEY, project_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, description TEXT,
        dept_code TEXT NOT NULL, industry_code TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES sys_user(id),
        current_stage_code TEXT, visibility_scope TEXT NOT NULL DEFAULT 'PUBLIC_INTERNAL', batch_id TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE activity (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES project(id),
        activity_type TEXT NOT NULL DEFAULT 'REVIEW', stage_code TEXT NOT NULL REFERENCES stage_definition(stage_code),
        stage_name TEXT NOT NULL, stage_order INTEGER NOT NULL, title TEXT NOT NULL, description TEXT,
        sort_order INTEGER NOT NULL DEFAULT 1, depends_on_activity_id TEXT REFERENCES activity(id),
        materials_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'PENDING',
        current_execution_id TEXT, created_by TEXT NOT NULL REFERENCES sys_user(id),
        created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        review_id TEXT REFERENCES review(id)
      );
      CREATE TABLE review_activity_spec (
        activity_id TEXT PRIMARY KEY REFERENCES activity(id) ON DELETE CASCADE,
        rubric_id TEXT REFERENCES rubric(id), allow_retry INTEGER NOT NULL DEFAULT 1,
        max_attempts INTEGER, retry_score_caps_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id)
        VALUES ('p1', 'P1', 'p1', 'D', 'I', 'u1'), ('p2', 'P2', 'p2', 'D', 'I', 'u1'), ('p3', 'P3', 'p3', 'D', 'I', 'u1');
      INSERT INTO activity (id, project_id, stage_code, stage_name, stage_order, title, created_by, review_id)
        VALUES ('a1', 'p1', 'S1', 's', 1, 't', 'u1', 'rv1'),
               ('a2', 'p2', 'S1', 's', 1, 't', 'u1', 'rv1'),
               ('a3', 'p3', 'S1', 's', 1, 't', 'u1', 'rv1');
      -- a1：沿用评审的版本 r1，原规则与 r1 一致 → 不变、不写审计
      -- a2：沿用评审的版本 r1，原规则是评审的“最多 3 次” → 改为 r1 的规则
      -- a3：评审项自己的版本 r2 → 改为 r2 的规则（不可再评）
      INSERT INTO review_activity_spec (activity_id, rubric_id, allow_retry, max_attempts, retry_score_caps_json)
        VALUES ('a1', NULL, 1, 2, '[100,90]'),
               ('a2', NULL, 1, 3, '[]'),
               ('a3', 'r2', 1, 3, '[]');
    `);

    runMigrations(db);

    const specs = db
      .prepare(
        'SELECT activity_id, allow_retry, max_attempts, retry_score_caps_json FROM review_activity_spec ORDER BY activity_id',
      )
      .all();
    expect(specs).toEqual([
      { activity_id: 'a1', allow_retry: 1, max_attempts: 2, retry_score_caps_json: '[100,90]' },
      { activity_id: 'a2', allow_retry: 1, max_attempts: 2, retry_score_caps_json: '[100,90]' },
      { activity_id: 'a3', allow_retry: 0, max_attempts: null, retry_score_caps_json: '[]' },
    ]);
    const audits = db
      .prepare(
        "SELECT target_id, actor_role, action, diff_snapshot FROM business_audit_log WHERE trace_id = 'migration-0011' ORDER BY target_id",
      )
      .all() as Array<{
      target_id: string;
      actor_role: string;
      action: string;
      diff_snapshot: string;
    }>;
    expect(audits.map((a) => [a.target_id, a.actor_role, a.action])).toEqual([
      ['a2', 'SYSTEM', 'ACTIVITY_RETRY_POLICY_MIGRATED'],
      ['a3', 'SYSTEM', 'ACTIVITY_RETRY_POLICY_MIGRATED'],
    ]);
    expect(JSON.parse(audits[0]!.diff_snapshot)).toEqual({
      rubricId: 'r1',
      before: { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [] },
      after: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] },
    });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // 再跑一次没有副作用
    runMigrations(db);
    expect(
      (
        db
          .prepare("SELECT COUNT(*) AS n FROM business_audit_log WHERE trace_id = 'migration-0011'")
          .get() as { n: number }
      ).n,
    ).toBe(2);
    db.close();
  });
});
