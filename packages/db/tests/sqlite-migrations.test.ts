import crypto from 'node:crypto';
import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { DatabaseSync } from 'node:sqlite';
import {
  describeStructure,
  compareStructure,
  loadSqliteMigrations,
  readSchemaVersion,
  runMigrations,
} from '../src/sqlite/migrate.ts';
import { removeTempDir } from '../../infrastructure/tests/support/temp-dir.ts';
import { createMaterialCatalogRepositories } from '../../infrastructure/src/repositories/sqlite/material-catalog.ts';
import { createTaskRepository } from '../../infrastructure/src/repositories/sqlite/tasks.ts';
import { createTemplateRepositories } from '../../infrastructure/src/repositories/sqlite/templates.ts';
import { planTaskTree } from '../../domain/src/tasks/tasks.ts';

const migrations = loadSqliteMigrations();
const baseline = migrations[0]!;

function memoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  return db;
}

/** 改成编号迁移之前建的库：结构由基线建出，但没有版本号 */
function unversionedDb(): DatabaseSync {
  const db = memoryDb();
  db.exec(baseline.sql);
  expect(readSchemaVersion(db)).toBe(0);
  return db;
}

const tmpDirs: string[] = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) removeTempDir(dir);
});

function migrationDir(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-sqlite-migrations-'));
  tmpDirs.push(dir);
  for (const [name, sql] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), sql);
  return dir;
}

describe('SQLite 编号迁移', () => {
  test('新库执行基线并记下版本号，再次执行什么都不做', () => {
    const db = memoryDb();
    expect(runMigrations(db).applied).toEqual(migrations.map((m) => m.filename));
    expect(readSchemaVersion(db)).toBe(migrations.length);
    expect(runMigrations(db).applied).toEqual([]);
  });

  test('之后的编号文件按顺序执行；失败的文件整体撤回，版本号停在上一个', () => {
    const dir = migrationDir({
      '0001_baseline.sql': baseline.sql,
      '0002_user_nickname.sql': 'ALTER TABLE sys_user ADD COLUMN nickname TEXT;',
      '0003_broken.sql':
        'ALTER TABLE sys_user ADD COLUMN motto TEXT;\nALTER TABLE no_such_table ADD COLUMN x TEXT;',
    });
    const db = memoryDb();
    expect(() => runMigrations(db, loadSqliteMigrations(dir))).toThrow(/no_such_table/);
    expect(readSchemaVersion(db)).toBe(2);
    const cols = (db.prepare('PRAGMA table_info(sys_user)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(cols).toContain('nickname');
    expect(cols).not.toContain('motto');
  });

  test('库的版本号比程序认识的新时拒绝启动', () => {
    const db = memoryDb();
    runMigrations(db);
    db.exec(`PRAGMA user_version = ${migrations.length + 1};`);
    expect(() => runMigrations(db)).toThrow(/比程序认识的/);
  });

  test('迁移文件名不合规或编号不连续时报错', () => {
    expect(() => loadSqliteMigrations(migrationDir({ '0001-baseline.sql': '' }))).toThrow(
      /文件名不合规/,
    );
    expect(() =>
      loadSqliteMigrations(migrationDir({ '0001_a.sql': '', '0003_c.sql': '' })),
    ).toThrow(/从 0001 起连续/);
  });
});

describe('没有版本号的旧 SQLite 库', () => {
  test('结构与基线一致：记为版本 1，数据保留', () => {
    const db = unversionedDb();
    db.exec(`INSERT INTO sys_config (config_key, config_value) VALUES ('k', 'v');`);
    expect(runMigrations(db).applied).toEqual(migrations.slice(1).map((m) => m.filename));
    expect(readSchemaVersion(db)).toBe(migrations.length);
    expect(db.prepare(`SELECT config_value FROM sys_config WHERE config_key = 'k'`).get()).toEqual({
      config_value: 'v',
    });
  });

  test('只缺索引或整张表：补上后记为版本 1', () => {
    const db = unversionedDb();
    db.exec('DROP INDEX idx_exec_activity; DROP TABLE dashboard_analysis;');
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    const names = (
      db
        .prepare(
          `SELECT name FROM sqlite_master WHERE name IN ('idx_exec_activity', 'dashboard_analysis')`,
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(names.sort()).toEqual(['dashboard_analysis', 'idx_exec_activity']);
  });

  test('列与基线不一致：提示重建，库保持原样', () => {
    const db = unversionedDb();
    db.exec('ALTER TABLE review DROP COLUMN rubric_lock_expires_at;');
    db.exec('DROP TABLE dashboard_analysis;');
    expect(() => runMigrations(db)).toThrow(
      /review 缺少列 rubric_lock_expires_at TEXT[\s\S]*bun run db:reset -- --yes/,
    );
    expect(readSchemaVersion(db)).toBe(0);
    expect(
      db.prepare(`SELECT name FROM sqlite_master WHERE name = 'dashboard_analysis'`).get(),
    ).toBeUndefined();
  });

  test('基线无法在旧表上执行（索引用到旧表没有的列）：同样提示重建', () => {
    const db = unversionedDb();
    db.exec('DROP INDEX idx_review_rubric; ALTER TABLE review DROP COLUMN rubric_id;');
    expect(() => runMigrations(db)).toThrow(/review 缺少列 rubric_id/);
    expect(readSchemaVersion(db)).toBe(0);
  });

  test('多出的列与多出的触发器都算不一致', () => {
    const reference = memoryDb();
    reference.exec(baseline.sql);
    const expected = describeStructure(reference);

    const extraColumn = unversionedDb();
    extraColumn.exec('ALTER TABLE project ADD COLUMN legacy_flag INTEGER;');
    expect(compareStructure(expected, describeStructure(extraColumn))).toEqual([
      'project 多出列 legacy_flag INTEGER',
    ]);

    const extraTrigger = unversionedDb();
    extraTrigger.exec(
      `CREATE TRIGGER trg_legacy BEFORE DELETE ON project BEGIN SELECT RAISE(ABORT, 'x'); END;`,
    );
    expect(compareStructure(expected, describeStructure(extraTrigger))).toEqual([
      '多出触发器 trg_legacy',
    ]);
  });

  test('0003 去掉 long_job.kind 的 CHECK：重建表后原有任务保留，新种类可写入，状态仍受限', () => {
    const db = memoryDb();
    const upTo2 = migrations.slice(0, 2);
    expect(runMigrations(db, upTo2).applied).toEqual(upTo2.map((m) => m.filename));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
       INSERT INTO long_job (id, kind, status, target_type, target_id, result_json, trace_id, created_by, finished_at)
       VALUES ('j1', 'RUBRIC_COPILOT', 'SUCCEEDED', 'REVIEW', 'r1', '{"ok":true}', 't1', 'u1', datetime('now'));`,
    );
    // 0002 的 CHECK 不认识新种类
    expect(() =>
      db.exec(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
         VALUES ('j0', 'SYSTEM_BACKUP', 'RUNNING', 'SYSTEM', 'DATABASE', 't0', 'u1');`,
      ),
    ).toThrow(/CHECK/);

    expect(runMigrations(db).applied).toEqual(migrations.slice(2).map((m) => m.filename));
    const kept = db
      .prepare('SELECT kind, status, result_json FROM long_job WHERE id = ?')
      .get('j1');
    expect(kept).toEqual({
      kind: 'RUBRIC_COPILOT',
      status: 'SUCCEEDED',
      result_json: '{"ok":true}',
    });
    db.exec(
      `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
       VALUES ('j2', 'SYSTEM_BACKUP', 'RUNNING', 'SYSTEM', 'DATABASE', 't2', 'u1');`,
    );
    expect(() =>
      db.exec(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
         VALUES ('j3', 'SYSTEM_BACKUP', 'PAUSED', 'SYSTEM', 'X', 't3', 'u1');`,
      ),
    ).toThrow(/CHECK/);
    // 执行中唯一与外键仍在
    expect(() =>
      db.exec(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
         VALUES ('j4', 'SYSTEM_BACKUP', 'RUNNING', 'SYSTEM', 'DATABASE', 't4', 'u1');`,
      ),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db.exec(
        `INSERT INTO long_job (id, kind, status, target_type, target_id, trace_id, created_by)
         VALUES ('j5', 'SYSTEM_BACKUP', 'SUCCEEDED', 'SYSTEM', 'DATABASE', 't5', 'nobody');`,
      ),
    ).toThrow(/FOREIGN KEY/);
    const indexes = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'long_job'")
        .all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);
    expect(indexes).toEqual(
      expect.arrayContaining([
        'uq_long_job_running',
        'idx_long_job_creator',
        'idx_long_job_target',
        'idx_long_job_finished',
      ]),
    );
  });

  test('0006 人员角色：系统管理员迁为管理账号，业务管理员迁为角色，其余为人员', () => {
    const db = memoryDb();
    const upTo5 = migrations.slice(0, 5);
    expect(runMigrations(db, upTo5).applied).toEqual(upTo5.map((m) => m.filename));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code, platform_role, is_expert)
       VALUES ('sys', 'sys', 'x', '系统管理员', 'D', 'I', 'SYS_ADMIN', 1),
              ('biz', 'biz', 'x', '业务管理员', 'D', 'I', 'BIZ_ADMIN', 1),
              ('usr', 'usr', 'x', '人员', 'D', 'I', 'USER', 0);`,
    );
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    const rows = db
      .prepare(
        'SELECT id, account_kind, is_leader, is_biz_admin, is_expert FROM sys_user ORDER BY id',
      )
      .all();
    expect(rows).toEqual([
      { id: 'biz', account_kind: 'PERSON', is_leader: 0, is_biz_admin: 1, is_expert: 1 },
      { id: 'sys', account_kind: 'ADMIN', is_leader: 0, is_biz_admin: 0, is_expert: 0 },
      { id: 'usr', account_kind: 'PERSON', is_leader: 0, is_biz_admin: 0, is_expert: 0 },
    ]);
    const cols = (db.prepare('PRAGMA table_info(sys_user)').all() as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(cols).not.toContain('platform_role');
    expect(() => db.exec(`UPDATE sys_user SET account_kind = 'ROOT' WHERE id = 'usr';`)).toThrow(
      /CHECK/,
    );
  });

  test('0007 项目集：批次改为项目集，没有批次的项目迁入默认项目集，项目集改为必填', () => {
    const db = memoryDb();
    const upTo6 = migrations.slice(0, 6);
    expect(runMigrations(db, upTo6).applied).toEqual(upTo6.map((m) => m.filename));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
       INSERT INTO project_batch (id, batch_code, name, sort_order) VALUES ('b1', 'B1', '第一批', 3);
       INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, batch_id)
       VALUES ('p1', 'P1', '有批次', 'D', 'I', 'u1', 'b1'),
              ('p2', 'P2', '没有批次', 'D', 'I', 'u1', NULL);
       INSERT INTO project_member (id, project_id, user_id, project_role) VALUES ('m1', 'p2', 'u1', 'OWNER');
       INSERT INTO dashboard_analysis (id, scope_type, scope_key, scope_json, data_fingerprint, output_json, model_name, created_by)
       VALUES ('a1', 'OVERVIEW', 'OVERVIEW:b1:-:-', '{"type":"OVERVIEW","batchId":"b1","stageCode":null}', 'f', '{}', 'm', 'u1');`,
    );
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    const sets = db
      .prepare('SELECT id, code, name, sort_order FROM project_set ORDER BY sort_order')
      .all() as Array<{
      id: string;
      code: string;
      name: string;
      sort_order: number;
    }>;
    expect(sets.map((x) => [x.code, x.sort_order])).toEqual([
      ['B1', 3],
      ['DEFAULT', 4],
    ]);
    expect(sets[1]!.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(db.prepare('SELECT id, project_set_id FROM project ORDER BY id').all()).toEqual([
      { id: 'p1', project_set_id: 'b1' },
      { id: 'p2', project_set_id: sets[1]!.id },
    ]);
    // 引用项目的表照旧：项目人员还在，外键仍然有效
    expect(db.prepare('SELECT project_id FROM project_member').all()).toEqual([
      { project_id: 'p2' },
    ]);
    expect(() =>
      db.exec(
        `INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, project_set_id)
         VALUES ('p3', 'P3', 'x', 'D', 'I', 'u1', NULL);`,
      ),
    ).toThrow(/NOT NULL/);
    expect(() =>
      db.exec(
        `INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, project_set_id)
         VALUES ('p4', 'P4', 'x', 'D', 'I', 'u1', 'nope');`,
      ),
    ).toThrow(/FOREIGN KEY/);
    expect(
      JSON.parse(
        (
          db.prepare(`SELECT scope_json FROM dashboard_analysis WHERE id = 'a1'`).get() as {
            scope_json: string;
          }
        ).scope_json,
      ),
    ).toEqual({ type: 'OVERVIEW', projectSetId: 'b1', stageCode: null });
  });

  test('0007 项目集：所有项目都有批次时不建默认项目集', () => {
    const db = memoryDb();
    runMigrations(db, migrations.slice(0, 6));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
       INSERT INTO project_batch (id, batch_code, name) VALUES ('b1', 'B1', '第一批');
       INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, batch_id)
       VALUES ('p1', 'P1', '有批次', 'D', 'I', 'u1', 'b1');`,
    );
    runMigrations(db);
    expect(db.prepare('SELECT code FROM project_set').all()).toEqual([{ code: 'B1' }]);
  });

  test('0008 五个环节：原阶段按编码并入，评审种类、评审、评审项随之改，项目不再有手工当前阶段', () => {
    const db = memoryDb();
    runMigrations(db, migrations.slice(0, 7));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
       INSERT INTO stage_definition (stage_code, name, sort_order, project_status_label) VALUES
         ('INITIATION', '立项', 1, '开始'), ('DESIGN', '设计', 2, NULL), ('DEVELOPMENT', '研发', 3, NULL),
         ('PRE_ACCEPTANCE', '初验', 4, '研发完成'), ('FINAL_ACCEPTANCE', '终验', 5, '交付'),
         ('POST_AUDIT', '后评价', 6, NULL);
       INSERT INTO project_set (id, code, name) VALUES ('s1', 'S1', '项目集一');
       INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, current_stage_code, project_set_id)
       VALUES ('p1', 'P1', '项目一', 'D', 'I', 'u1', 'DESIGN', 's1');
       INSERT INTO review_kind (kind_code, name, stage_code) VALUES
         ('DESIGN_REVIEW', '系统设计评审', 'DESIGN'), ('PRE_REVIEW', '初验评审', 'PRE_ACCEPTANCE');
       INSERT INTO review (id, review_code, title, kind_code, stage_code, created_by)
       VALUES ('r1', 'R1', '初验评审', 'PRE_REVIEW', 'PRE_ACCEPTANCE', 'u1');
       INSERT INTO activity (id, project_id, stage_code, stage_name, stage_order, title, created_by) VALUES
         ('a1', 'p1', 'DEVELOPMENT', '研发', 3, '研发检查', 'u1'),
         ('a2', 'p1', 'POST_AUDIT', '后评价', 6, '后评价', 'u1'),
         ('a3', 'p1', 'FINAL_ACCEPTANCE', '终验', 5, '终验评审', 'u1');
       INSERT INTO dashboard_analysis (id, scope_type, scope_key, scope_json, data_fingerprint, output_json, model_name, created_by)
       VALUES ('d1', 'OVERVIEW', 'OVERVIEW:s1:DESIGN:-', '{"type":"OVERVIEW","projectSetId":"s1","stageCode":"design"}', 'f', '{}', 'm', 'u1');`,
    );
    runMigrations(db, migrations.slice(0, 8));
    expect(readSchemaVersion(db)).toBe(8);
    expect(
      db
        .prepare('SELECT stage_code, name, sort_order FROM stage_definition ORDER BY sort_order')
        .all(),
    ).toEqual([
      { stage_code: 'INITIATION', name: '立项', sort_order: 1 },
      { stage_code: 'DAILY', name: '日常管理', sort_order: 2 },
      { stage_code: 'INITIAL_ACCEPTANCE', name: '初验', sort_order: 3 },
      { stage_code: 'FINAL_ACCEPTANCE', name: '终验', sort_order: 4 },
      { stage_code: 'DELIVERY', name: '交付', sort_order: 5 },
    ]);
    expect(
      db.prepare('SELECT kind_code, stage_code FROM review_kind ORDER BY kind_code').all(),
    ).toEqual([
      { kind_code: 'DESIGN_REVIEW', stage_code: 'DAILY' },
      { kind_code: 'PRE_REVIEW', stage_code: 'INITIAL_ACCEPTANCE' },
    ]);
    expect(db.prepare('SELECT stage_code FROM review').get()).toEqual({
      stage_code: 'INITIAL_ACCEPTANCE',
    });
    expect(
      db.prepare('SELECT id, stage_code, stage_name, stage_order FROM activity ORDER BY id').all(),
    ).toEqual([
      { id: 'a1', stage_code: 'DAILY', stage_name: '日常管理', stage_order: 2 },
      { id: 'a2', stage_code: 'DAILY', stage_name: '日常管理', stage_order: 2 },
      { id: 'a3', stage_code: 'FINAL_ACCEPTANCE', stage_name: '终验', stage_order: 4 },
    ]);
    const projectColumns = (
      db.prepare('PRAGMA table_info(project)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(projectColumns).not.toContain('current_stage_code');
    expect(db.prepare('SELECT id, project_set_id FROM project').all()).toEqual([
      { id: 'p1', project_set_id: 's1' },
    ]);
    const analysis = db
      .prepare(`SELECT scope_key, scope_json FROM dashboard_analysis WHERE id = 'd1'`)
      .get() as { scope_key: string; scope_json: string };
    expect(analysis.scope_key).toBe('OVERVIEW:s1:DAILY:-');
    expect(JSON.parse(analysis.scope_json).stageCode).toBe('DAILY');
    // 外键仍然有效：只认五个环节
    expect(() =>
      db.exec(`INSERT INTO review_kind (kind_code, name, stage_code) VALUES ('X', 'x', 'DESIGN');`),
    ).toThrow(/FOREIGN KEY/);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('0010~0012 任务模板与元任务：评审种类并入评审类的任务模板，自定义种类留在原环节下', () => {
    const db = memoryDb();
    runMigrations(db, migrations.slice(0, 9));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
       INSERT INTO review_kind (kind_code, name, stage_code, allow_late_join, sort_order, is_active) VALUES
         ('INIT_REVIEW', '立项评审', 'INITIATION', 1, 1, 1),
         ('DESIGN_REVIEW', '系统设计评审', 'DAILY', 0, 2, 1),
         ('SECURITY_REVIEW', '安全专项评审', 'FINAL_ACCEPTANCE', 0, 7, 0);
       INSERT INTO review (id, review_code, title, kind_code, stage_code, created_by)
       VALUES ('r1', 'R1', '安全评审', 'SECURITY_REVIEW', 'FINAL_ACCEPTANCE', 'u1');`,
    );
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
        name: string;
      }>
    ).map((t) => t.name);
    expect(tables).toContain('task_template');
    expect(tables).not.toContain('review_kind');

    const row = (code: string) =>
      db
        .prepare(
          `SELECT task_kind, parent_code, sort_order, is_active, default_review_model_id
           FROM task_template WHERE code = ?`,
        )
        .get(code);
    expect(row('SECURITY_REVIEW')).toEqual({
      task_kind: 'REVIEW',
      parent_code: 'FINAL_ACCEPTANCE',
      sort_order: 107,
      is_active: 0,
      // 自定义种类不设默认评审模型，由业务管理员按需选
      default_review_model_id: null,
    });
    expect(row('INIT_REVIEW')).toMatchObject({ sort_order: 4 });
    expect(row('INIT_TECH_REVIEW')).toMatchObject({
      parent_code: 'INITIATION',
      default_review_model_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03',
    });
    expect(row('DESIGN_REVIEW')).toMatchObject({
      default_review_model_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
    });
    expect(row('RD_MANAGEMENT')).toMatchObject({ task_kind: 'MANAGEMENT', parent_code: null });
    expect(
      db.prepare(`SELECT exit_codes_json FROM task_template WHERE code = 'DELIVERY'`).get(),
    ).toEqual({ exit_codes_json: '["OUTCOME_COLLECTION","CAPABILITY_INTAKE"]' });

    // 0011 元任务：附录 B 的 41 个，预设写进业务模型中的任务；自定义种类不带预设
    expect(db.prepare('SELECT COUNT(*) AS n FROM meta_task_template').get()).toEqual({ n: 41 });
    const presetsOf = (code: string) =>
      JSON.parse(
        (
          db
            .prepare('SELECT preset_meta_tasks_json AS p FROM task_template WHERE code = ?')
            .get(code) as { p: string }
        ).p,
      ) as Array<{ metaTaskCode: string; phase: string | null }>;
    // 0012：评审沿用评审通用流程（自定义种类也一样），元任务带适用条件
    const usesCommon = (code: string) =>
      (
        db.prepare('SELECT uses_common_flow AS u FROM task_template WHERE code = ?').get(code) as {
          u: number;
        }
      ).u;
    expect(presetsOf('SECURITY_REVIEW')).toEqual([]);
    expect(usesCommon('SECURITY_REVIEW')).toBe(1);
    expect(presetsOf('INIT_REVIEW')).toEqual([]);
    expect(usesCommon('INIT_REVIEW')).toBe(1);
    const flow = JSON.parse(
      (
        db
          .prepare(`SELECT preset_meta_tasks_json AS p FROM common_flow WHERE task_kind = 'REVIEW'`)
          .get() as {
          p: string;
        }
      ).p,
    ) as Array<{ metaTaskCode: string }>;
    expect(flow).toHaveLength(13);
    expect(
      db
        .prepare(
          `SELECT condition, completion_mode FROM meta_task_template WHERE code = 'ROOM_PREP'`,
        )
        .get(),
    ).toEqual({ condition: 'FORMAL_MEETING', completion_mode: 'CONFIRMED' });
    const metaColumns = (
      db.prepare('PRAGMA table_info(meta_task_template)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(metaColumns).not.toContain('completion');
    expect(metaColumns).toContain('note');
    expect(presetsOf('CAPABILITY_INTAKE').map((p) => p.metaTaskCode)).toEqual([
      'UPLOAD_CAPABILITY_LIST',
      'MATCH_CAPABILITY_CATALOG',
      'RECORD_INTAKE',
    ]);

    // 0013：材料名录与材料集；任务模板的默认材料集（自定义种类不带）
    expect(db.prepare('SELECT COUNT(*) AS n FROM material_kind').get()).toEqual({ n: 16 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM material_set').get()).toEqual({ n: 11 });
    const defaultSet = (code: string) =>
      (
        db
          .prepare('SELECT default_material_set_code AS s FROM task_template WHERE code = ?')
          .get(code) as { s: string | null }
      ).s;
    expect(defaultSet('INIT_REVIEW')).toBe('INITIATION_SET');
    expect(defaultSet('INITIAL_TEST')).toBe('INITIAL_TEST_SET');
    expect(defaultSet('SECURITY_REVIEW')).toBeNull();

    // 评审仍指向原种类；外键改指任务模板
    expect(db.prepare('SELECT kind_code FROM review').get()).toEqual({
      kind_code: 'SECURITY_REVIEW',
    });
    expect(() =>
      db.exec(
        `INSERT INTO review (id, review_code, title, kind_code, stage_code, created_by)
         VALUES ('r2', 'R2', 'x', 'NOPE', 'DAILY', 'u1');`,
      ),
    ).toThrow(/FOREIGN KEY/);
    // 检查必须写检查种类；除研发管理外都要有上级
    expect(() =>
      db.exec(
        `INSERT INTO task_template (code, name, task_kind, parent_code) VALUES ('C1', 'c', 'CHECK', 'DAILY');`,
      ),
    ).toThrow(/CHECK/);
    expect(() =>
      db.exec(`INSERT INTO task_template (code, name, task_kind) VALUES ('G1', 'g', 'GENERAL');`),
    ).toThrow(/CHECK/);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('0014 任务树：评审分派改名；已有项目集按当前模板建一次任务树，与建立项目集时复制的一致', async () => {
    const db = memoryDb();
    runMigrations(db, migrations.slice(0, 13));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');
       INSERT INTO project_set (id, code, name, sort_order) VALUES ('ps1', 'S1', '一批', 1);
       INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, project_set_id)
       VALUES ('p1', 'P1', '项目一', 'D', 'I', 'u1', 'ps1');
       INSERT INTO review (id, review_code, title, kind_code, stage_code, created_by)
       VALUES ('r1', 'R1', '设计评审', 'DESIGN_REVIEW', 'DAILY', 'u1');
       INSERT INTO task (id, task_type, title, assignee_id, source_type, source_id, created_by)
       VALUES ('a1', 'REVIEW', '分派', 'u1', 'REVIEW', 'r1', 'u1');
       INSERT INTO task_project (task_id, project_id) VALUES ('a1', 'p1');`,
    );
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    // 评审分派原样改名
    expect(db.prepare('SELECT id, title FROM review_assignment').all()).toEqual([
      { id: 'a1', title: '分派' },
    ]);
    expect(db.prepare('SELECT task_id, project_id FROM review_assignment_project').all()).toEqual([
      { task_id: 'a1', project_id: 'p1' },
    ]);

    // 必要性与预设的前置任务
    const tpl = (code: string) =>
      db
        .prepare(
          'SELECT is_required, predecessor_codes_json AS p FROM task_template WHERE code = ?',
        )
        .get(code);
    expect(tpl('INITIATION')).toEqual({ is_required: 1, p: '[]' });
    expect(tpl('INIT_REVIEW')).toEqual({ is_required: 0, p: '["INIT_PREP"]' });
    expect(tpl('FINAL_ACCEPT_REVIEW')).toEqual({
      is_required: 0,
      p: '["OUTCOME_CHECK", "INCOME_AUDIT"]',
    });

    // 与建立项目集时按同一份模板复制出的任务树逐项对照（编号不同，按模板编码比较）
    const repos = { ...createTemplateRepositories(db), ...createMaterialCatalogRepositories(db) };
    const plan = planTaskTree(
      {
        templates: await repos.taskTemplates.listTaskTemplates(),
        flows: await repos.commonFlows.listCommonFlows(),
        metaTemplates: await repos.metaTaskTemplates.listMetaTaskTemplates(),
        materialSets: await repos.materialSets.listMaterialSets(),
        materialKinds: await repos.materialKinds.listMaterialKinds(),
      },
      'ps1',
      () => crypto.randomUUID(),
    );
    const tasks = createTaskRepository(db);
    const migrated = await tasks.listTasks('ps1');
    const shape = (
      list: Array<{
        id: string;
        templateCode: string;
        parentId: string | null;
        predecessorIds: string[];
        exitTaskIds: string[];
        isRequired: boolean;
        name: string;
      }>,
    ) => {
      const code = new Map(list.map((t) => [t.id, t.templateCode]));
      return list
        .map((t) => ({
          code: t.templateCode,
          name: t.name,
          parent: t.parentId ? code.get(t.parentId) : null,
          preds: t.predecessorIds.map((x) => code.get(x)).sort(),
          exits: t.exitTaskIds.map((x) => code.get(x)).sort(),
          required: t.isRequired,
        }))
        .sort((a, b) => a.code.localeCompare(b.code));
    };
    expect(shape(migrated)).toEqual(shape(plan.tasks));
    expect(migrated).toHaveLength(20);
    const metaCount = (await tasks.listMetaTasks('ps1')).length;
    expect(metaCount).toBe(plan.metaTasks.length);
    const lists = await tasks.listMaterialLists('ps1');
    expect(lists.map((l) => l.entries.length).sort()).toEqual(
      plan.materialLists.map((l) => l.entries.length).sort(),
    );
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('0015 任务项：已有项目集的每个任务（研发管理与环节除外）加入集里的全部项目', () => {
    const db = memoryDb();
    runMigrations(db, migrations.slice(0, 6));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');`,
    );
    runMigrations(db, migrations.slice(0, 7));
    db.exec(
      `INSERT INTO project_set (id, code, name, sort_order) VALUES ('ps1', 'S1', '一批', 1);
       INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, project_set_id)
       VALUES ('p1', 'P1', '项目一', 'D', 'I', 'u1', 'ps1'), ('p2', 'P2', '项目二', 'D', 'I', 'u1', 'ps1');`,
    );
    runMigrations(db, migrations.slice(0, 14));
    const leaf = db
      .prepare(
        `SELECT COUNT(*) AS n FROM task WHERE project_set_id = 'ps1' AND task_kind NOT IN ('MANAGEMENT', 'STAGE')`,
      )
      .get() as { n: number };
    expect(leaf.n).toBe(14);
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    const rows = db
      .prepare(
        `SELECT project_id, COUNT(*) AS n, SUM(completed_at IS NULL AND removed_at IS NULL) AS open
         FROM task_item GROUP BY project_id ORDER BY project_id`,
      )
      .all();
    expect(rows).toEqual([
      { project_id: 'p1', n: 14, open: 14 },
      { project_id: 'p2', n: 14, open: 14 },
    ]);
    expect(
      db
        .prepare(
          `SELECT DISTINCT is_required, notify_member_scope, notify_admin_ids_json FROM meta_task`,
        )
        .all(),
    ).toEqual([{ is_required: 0, notify_member_scope: 'ALL', notify_admin_ids_json: '[]' }]);
    // 元任务的完成记录：业务管理员的不按项目，同一项只能记一次
    const meta = db.prepare(`SELECT id FROM meta_task LIMIT 1`).get() as { id: string };
    db.prepare(`INSERT INTO meta_task_progress (id, meta_task_id) VALUES ('g1', ?)`).run(meta.id);
    expect(() =>
      db.prepare(`INSERT INTO meta_task_progress (id, meta_task_id) VALUES ('g2', ?)`).run(meta.id),
    ).toThrow(/UNIQUE/);
    db.prepare(
      `INSERT INTO meta_task_progress (id, meta_task_id, project_id) VALUES ('g3', ?, 'p1')`,
    ).run(meta.id);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  test('0016 评审接入评审任务：已有评审按项目集与种类接到任务上，多出来的照模板增加任务', () => {
    const db = memoryDb();
    runMigrations(db, migrations.slice(0, 6));
    db.exec(
      `INSERT INTO sys_user (id, username, password_hash, display_name, dept_code, industry_code)
       VALUES ('u1', 'u1', 'x', '用户一', 'D', 'I');`,
    );
    runMigrations(db, migrations.slice(0, 7));
    db.exec(
      `INSERT INTO project_set (id, code, name, sort_order) VALUES ('ps1', 'S1', '一批', 1);
       INSERT INTO project (id, project_code, name, dept_code, industry_code, owner_id, project_set_id)
       VALUES ('p1', 'P1', '项目一', 'D', 'I', 'u1', 'ps1'), ('p2', 'P2', '项目二', 'D', 'I', 'u1', 'ps1');`,
    );
    runMigrations(db, migrations.slice(0, 15));
    db.exec(
      `INSERT INTO review (id, review_code, title, kind_code, stage_code, status, created_by, created_at)
       VALUES ('rA', 'RV-2026-001', '第一次立项评审', 'INIT_REVIEW', 'INITIATION', 'IN_PROGRESS', 'u1', '2026-01-01 00:00:00'),
              ('rB', 'RV-2026-002', '补评的立项评审', 'INIT_REVIEW', 'INITIATION', 'PLANNING', 'u1', '2026-02-01 00:00:00'),
              ('rC', 'RV-2026-003', '还没有项目的设计评审', 'DESIGN_REVIEW', 'DAILY', 'PLANNING', 'u1', '2026-03-01 00:00:00');
       INSERT INTO activity (id, project_id, stage_code, stage_name, stage_order, title, status, created_by, review_id)
       VALUES ('a1', 'p1', 'INITIATION', '立项', 1, '第一次立项评审', 'PASSED', 'u1', 'rA'),
              ('a2', 'p2', 'INITIATION', '立项', 1, '补评的立项评审', 'PENDING', 'u1', 'rB');`,
    );
    runMigrations(db);
    expect(readSchemaVersion(db)).toBe(migrations.length);
    const taskOf = (reviewId: string) =>
      db
        .prepare(
          `SELECT t.id, t.name, t.template_code AS code, t.started_at IS NOT NULL AS started,
                  p.template_code AS parent
           FROM review r JOIN task t ON t.id = r.task_id LEFT JOIN task p ON p.id = t.parent_id
           WHERE r.id = ?`,
        )
        .get(reviewId) as {
        id: string;
        name: string;
        code: string;
        started: number;
        parent: string;
      };
    const a = taskOf('rA');
    const b = taskOf('rB');
    const c = taskOf('rC');
    // 第一个立项评审接到模板复制的立项评审任务上；第二个照模板增加一个，名称用评审标题
    expect(a).toMatchObject({ name: '立项评审', code: 'INIT_REVIEW', started: 1 });
    expect(b).toMatchObject({
      name: '补评的立项评审',
      code: 'INIT_REVIEW',
      parent: 'INITIATION',
      started: 0,
    });
    // 没有评审项的评审接到排序第一的项目集
    expect(c).toMatchObject({ code: 'DESIGN_REVIEW', started: 0 });
    const items = (taskId: string) =>
      db
        .prepare(
          `SELECT project_id AS p, completed_at IS NOT NULL AS done, removed_reason AS removed
           FROM task_item WHERE task_id = ? ORDER BY project_id`,
        )
        .all(taskId);
    expect(items(a.id)).toEqual([
      { p: 'p1', done: 1, removed: null },
      { p: 'p2', done: 0, removed: '未参加此评审' },
    ]);
    expect(items(b.id)).toEqual([
      { p: 'p1', done: 0, removed: '未参加此评审' },
      { p: 'p2', done: 0, removed: null },
    ]);
    expect(items(c.id).map((r: any) => r.removed)).toEqual(['未参加此评审', '未参加此评审']);
    // 增加的任务连同预设元任务与材料清单，与模板复制的同种任务一样
    const metaCount = (taskId: string) =>
      (
        db.prepare('SELECT COUNT(*) AS n FROM meta_task WHERE task_id = ?').get(taskId) as {
          n: number;
        }
      ).n;
    expect(metaCount(b.id)).toBe(metaCount(a.id));
    expect(metaCount(b.id)).toBeGreaterThan(0);
    const listCount = (taskId: string) =>
      (
        db.prepare('SELECT COUNT(*) AS n FROM material_list WHERE task_id = ?').get(taskId) as {
          n: number;
        }
      ).n;
    expect(listCount(b.id)).toBe(listCount(a.id));
    // 还没有评审的评审任务，照建立时的做法建立评审：标题取任务名称，任务里的项目各加一个评审项
    const fresh = db
      .prepare(
        `SELECT t.template_code AS code, r.title, r.status, r.review_code AS reviewCode,
                (SELECT COUNT(*) FROM activity x WHERE x.review_id = r.id) AS items,
                (SELECT COUNT(*) FROM review_activity_spec s JOIN activity x ON x.id = s.activity_id
                  WHERE x.review_id = r.id) AS specs
         FROM task t JOIN review r ON r.task_id = t.id
         WHERE t.task_kind = 'REVIEW' AND r.id NOT IN ('rA', 'rB', 'rC')
         ORDER BY t.sort_order, t.template_code`,
      )
      .all() as Array<{
      code: string;
      title: string;
      status: string;
      reviewCode: string;
      items: number;
      specs: number;
    }>;
    expect(fresh.map((r) => r.code).sort()).toEqual([
      'FINAL_ACCEPT_REVIEW',
      'INIT_BIZ_REVIEW',
      'INIT_TECH_REVIEW',
      'PRE_ACCEPT_REVIEW',
    ]);
    for (const r of fresh) {
      expect(r).toMatchObject({ status: 'PLANNING', items: 2, specs: 2 });
      expect(r.reviewCode).toMatch(/^RV-\d{4}-\d{3}$/);
    }
    const unlinked = db
      .prepare(
        `SELECT COUNT(*) AS n FROM task t WHERE t.task_kind = 'REVIEW'
           AND NOT EXISTS (SELECT 1 FROM review r WHERE r.task_id = t.id)`,
      )
      .get() as { n: number };
    expect(unlinked.n).toBe(0);
    const codes = db.prepare('SELECT review_code FROM review').all() as Array<{
      review_code: string;
    }>;
    expect(new Set(codes.map((c) => c.review_code)).size).toBe(codes.length);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});
