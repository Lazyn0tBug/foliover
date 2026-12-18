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
      derived_from_review_id: null,
      status: 'DRAFT',
      created_by: 'u1',
    };
    const materials = [{ id: 'm1', title: '方案.pdf', isOnline: false, artifactId: 'f1' }];
    const params = { expertsPerProject: 2 };
    const fromSqlite = sqlite.mapReviewRow({
      ...base,
      materials_json: JSON.stringify(materials),
      dispatch_params_json: JSON.stringify(params),
      created_at: sqliteTime,
      updated_at: sqliteTime,
    });
    const fromPg = pg.mapReviewRow({
      ...base,
      materials_json: materials,
      dispatch_params_json: params,
      created_at: pgTime,
      updated_at: pgTime,
    });
    expect(fromSqlite).toEqual(fromPg);
    expect(fromSqlite.createdAt).toBe('2026-12-17T03:00:00.000Z');
    expect(fromSqlite.materials).toEqual(materials);
    expect(fromSqlite.dispatchParams).toEqual(params as never);
    expect(fromSqlite.derivedFromReviewId).toBeNull();
  });

  test('评分模型基线：冻结与确认时间在两种数据库上转出同样的结果，确认的修订号转成数字', () => {
    const row = {
      id: 'rb1',
      rubric_id: 'rm1',
      rubric_code: 'RB',
      rubric_name: '模型',
      kind: 'REVIEW',
      review_id: 'rv1',
      revision: 3,
      confirmed_by: 'u1',
      copied_from_baseline_id: 'rb0',
      source_type: 'CLONE',
      sop_markdown: '',
      created_by: 'u1',
    };
    const schema = { dimensions: [] };
    const fromSqlite = sqlite.mapRubricBaselineRow({
      ...row,
      frozen_at: sqliteTime,
      confirmed_at: sqliteTime,
      confirmed_revision: '3',
      source_meta_json: JSON.stringify({ copiedFromKind: 'INITIAL' }),
      schema_json: JSON.stringify(schema),
      created_at: sqliteTime,
      updated_at: sqliteTime,
      review_code: 'RV-1',
    });
    const fromPg = pg.mapRubricBaselineRow({
      ...row,
      frozen_at: pgTime,
      confirmed_at: pgTime,
      confirmed_revision: 3,
      source_meta_json: { copiedFromKind: 'INITIAL' },
      schema_json: schema,
      created_at: pgTime,
      updated_at: pgTime,
      review_code: 'RV-1',
    });
    expect(fromSqlite).toEqual(fromPg);
    expect(fromSqlite.frozenAt).toBe('2026-12-17T03:00:00.000Z');
    expect(fromSqlite.confirmedRevision).toBe(3);
    // 完整基线不带评审的编码与标题（那是概要里的字段）
    expect('reviewCode' in fromSqlite).toBe(false);

    const initial = sqlite.mapRubricBaselineSummaryRow({
      ...row,
      kind: 'INITIAL',
      review_id: null,
      frozen_at: null,
      confirmed_at: null,
      confirmed_revision: null,
      created_at: sqliteTime,
      updated_at: sqliteTime,
    });
    expect(initial.frozenAt).toBeNull();
    expect(initial.confirmedRevision).toBeNull();
    expect(initial.reviewCode).toBeNull();
  });

  test('SQLite 的 JSON 文本坏了时退回默认值，PostgreSQL 的 jsonb 原样返回', () => {
    expect(sqlite.sqliteRowCodec.json('materials_json', '{坏', [])).toEqual([]);
    expect(pg.pgRowCodec.json('materials_json', '2026-12-17', '')).toBe('2026-12-17');
  });
});
