import { describe, expect, test } from 'bun:test';
import * as pg from '../src/repositories/pg/row-mappers.ts';
import * as sqlite from '../src/repositories/sqlite/row-mappers.ts';

/**
 * 行转换只写一份（repositories/row-mappers.ts），两种数据库的差别只在 RowCodec。
 * 这里用同一条数据在两种数据库里的读出形式（SQLite：UTC 文本与 JSON 文本；PostgreSQL：Date 与已解析的 jsonb）
 * 检查转换结果一致。
 */
describe('两种数据库共用的行转换', () => {
  const sqliteTime = '2026-12-17 03:00:00';
  const pgTime = new Date('2026-12-17T03:00:00.000Z');

  test('评审：时间与 JSON 列在两种数据库上转出同样的结果', () => {
    const base = {
      id: 'rv1',
      review_code: 'R-1',
      title: '设计评审',
      kind_code: 'DESIGN',
      stage_code: 'S1',
      rubric_id: null,
      rubric_owned: 1,
      rubric_confirmed_by: null,
      derived_from_review_id: null,
      rubric_lock_user_id: null,
      status: 'DRAFT',
      created_by: 'u1',
    };
    const materials = [{ id: 'm1', title: '方案.pdf', isOnline: false, artifactId: 'f1' }];
    const params = { expertsPerProject: 2 };
    const fromSqlite = sqlite.mapReviewRow({
      ...base,
      rubric_confirmed_at: null,
      rubric_lock_expires_at: sqliteTime,
      materials_json: JSON.stringify(materials),
      dispatch_params_json: JSON.stringify(params),
      created_at: sqliteTime,
      updated_at: sqliteTime,
    });
    const fromPg = pg.mapReviewRow({
      ...base,
      rubric_owned: true,
      rubric_confirmed_at: null,
      rubric_lock_expires_at: pgTime,
      materials_json: materials,
      dispatch_params_json: params,
      created_at: pgTime,
      updated_at: pgTime,
    });
    expect(fromSqlite).toEqual(fromPg);
    expect(fromSqlite.createdAt).toBe('2026-12-17T03:00:00.000Z');
    expect(fromSqlite.materials).toEqual(materials);
    expect(fromSqlite.dispatchParams).toEqual(params as never);
    expect(fromSqlite.rubricConfirmedAt).toBeNull();
  });

  test('评分模型版本：是否完成由完成时间决定，完成后不再属于某个评审', () => {
    const row = {
      id: 'rb1',
      code: 'RB',
      name: '模型',
      version: 3,
      owner_review_id: 'rv1',
      source_type: 'EXCEL',
    };
    const open = { ...row, completed_at: null };
    expect(sqlite.mapRubricVersionRow({ ...open, updated_at: sqliteTime })).toEqual(
      pg.mapRubricVersionRow({ ...open, updated_at: pgTime }),
    );
    const done = sqlite.mapRubricVersionRow({
      ...row,
      completed_at: sqliteTime,
      updated_at: sqliteTime,
    });
    expect(done).toEqual(
      pg.mapRubricVersionRow({ ...row, completed_at: pgTime, updated_at: pgTime }),
    );
    expect(done.completed).toBe(true);
    expect(done.ownerReviewId).toBeNull();
  });

  test('SQLite 的 JSON 文本坏了时退回默认值，PostgreSQL 的 jsonb 原样返回', () => {
    expect(sqlite.sqliteRowCodec.json('materials_json', '{坏', [])).toEqual([]);
    expect(pg.pgRowCodec.json('materials_json', '2026-12-17', '')).toBe('2026-12-17');
  });
});
