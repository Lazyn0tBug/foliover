import { describe, expect, test } from 'bun:test';
import { DatabaseSync } from 'node:sqlite';
import { UpdateBuilder } from '../src/repositories/update-builder.ts';

describe('UpdateBuilder', () => {
  test('SQLite：跳过 undefined，JSON 序列化、布尔转 0/1，并追加 updated_at', () => {
    const { sql, args } = new UpdateBuilder('sqlite', 'review')
      .set('title', '新标题')
      .set('rubric_id', undefined)
      .setJson('materials_json', [{ name: 'a' }])
      .setBoolean('rubric_owned', true)
      .setJson('dispatch_params_json', null)
      .buildById('r1');
    expect(sql).toBe(
      "UPDATE review SET title = ?, materials_json = ?, rubric_owned = ?, dispatch_params_json = ?, updated_at = datetime('now') WHERE id = ?",
    );
    expect(args).toEqual(['新标题', '[{"name":"a"}]', 1, null, 'r1']);
  });

  test('PostgreSQL：$n 编号连续，JSON 与时间带类型转换，额外条件接在 id 之后', () => {
    const update = new UpdateBuilder('postgres', 'review_execution')
      .set('rubric_id', 'rb1')
      .setJson('rubric_snapshot_json', { v: 1 })
      .setTimestamp('rubric_lock_expires_at', '2026-12-17T03:00:00.000Z')
      .setBoolean('rubric_owned', false)
      .setNull('rubric_lock_user_id')
      .setNow('rubric_confirmed_at');
    const first = update.buildById('e1', { extraWhereSql: "lifecycle_status = 'PREPARING'" });
    expect(first.sql).toBe(
      "UPDATE review_execution SET rubric_id = $1, rubric_snapshot_json = $2::text::jsonb, rubric_lock_expires_at = $3::timestamptz, rubric_owned = $4, rubric_lock_user_id = NULL, rubric_confirmed_at = NOW(), updated_at = NOW() WHERE id = $5 AND lifecycle_status = 'PREPARING'",
    );
    expect(first.args).toEqual(['rb1', '{"v":1}', '2026-12-17T03:00:00.000Z', false, 'e1']);
    // build 不改动内部状态，重复调用结果一致
    expect(update.buildById('e1', { extraWhereSql: "lifecycle_status = 'PREPARING'" })).toEqual(
      first,
    );
  });

  test('没有任何改动时 hasChanges 为 false，buildById 拒绝生成空语句', () => {
    const update = new UpdateBuilder('sqlite', 'task').set('title', undefined);
    expect(update.hasChanges).toBe(false);
    expect(() => update.buildById('t1')).toThrow();
  });

  test('列名与表名只接受小写标识符', () => {
    expect(() => new UpdateBuilder('sqlite', 'task; DROP TABLE x')).toThrow('非法的 SQL 标识符');
    expect(() => new UpdateBuilder('sqlite', 'task').set('title = 1, status', 'x')).toThrow(
      '非法的 SQL 标识符',
    );
  });

  test('生成的语句在 SQLite 上可直接执行', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE task (id TEXT PRIMARY KEY, title TEXT, status TEXT, updated_at TEXT)');
    db.prepare('INSERT INTO task (id, title, status) VALUES (?, ?, ?)').run('t1', '旧', 'OPEN');
    const { sql, args } = new UpdateBuilder('sqlite', 'task').set('title', '新').buildById('t1');
    db.prepare(sql).run(...(args as string[]));
    const row = db.prepare('SELECT title, status, updated_at FROM task WHERE id = ?').get('t1') as {
      title: string;
      status: string;
      updated_at: string | null;
    };
    expect(row.title).toBe('新');
    expect(row.status).toBe('OPEN');
    expect(row.updated_at).not.toBeNull();
  });
});
