import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { sqliteTimeToIso } from '../../db/src/pg/converters.ts';
import { SEED_USERS } from '../../db/src/seed-data.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../src/repositories/factory.ts';
import { removeTempDir } from './support/temp-dir.ts';

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('SQLite 时间读出统一为 ISO 8601 UTC', () => {
  test('sqliteTimeToIso：SQLite 的 UTC 文本补上 Z，ISO 原样规整，空值与非时间文本不变', () => {
    expect(sqliteTimeToIso('2026-12-17 03:00:00')).toBe('2026-12-17T03:00:00.000Z');
    expect(sqliteTimeToIso('2026-12-17 03:00:00.123')).toBe('2026-12-17T03:00:00.123Z');
    // 不带时区的 T 写法同样按 UTC，而不是本机时区
    expect(sqliteTimeToIso('2026-12-17T03:00:00')).toBe('2026-12-17T03:00:00.000Z');
    expect(sqliteTimeToIso('2026-12-17T03:00:00Z')).toBe('2026-12-17T03:00:00.000Z');
    expect(sqliteTimeToIso('2026-12-17T12:00:00+09:00')).toBe('2026-12-17T03:00:00.000Z');
    expect(sqliteTimeToIso(null)).toBeNull();
    expect(sqliteTimeToIso(undefined)).toBeNull();
    expect(sqliteTimeToIso('  ')).toBeNull();
    expect(sqliteTimeToIso('不是时间')).toBe('不是时间');
  });

  describe('仓储读出', () => {
    let tmpDir: string;
    let repos: RepositoryContext;

    beforeAll(async () => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-sqlite-time-'));
      repos = await createRepositoryContext({
        driver: 'sqlite',
        dbPath: path.join(tmpDir, 'time.sqlite'),
      });
    });

    afterAll(async () => {
      await repos.maintenance.close();
      removeTempDir(tmpDir);
    });

    test('列默认值与 datetime(now) 写入的时间读出为 ISO，且就是当前的 UTC 时间', async () => {
      const before = Date.now();
      await repos.systemConfig.upsertConfig('test.time_probe', 1, SEED_USERS[0].id);
      const item = (await repos.systemConfig.listConfigs()).find(
        (c) => c.configKey === 'test.time_probe',
      );
      expect(item?.updatedAt).toMatch(ISO_UTC);
      // SQLite 只精确到秒：与写入前后的时间相差不超过 2 秒（若按本机时区解析会差几个小时）
      const t = Date.parse(item!.updatedAt);
      expect(t).toBeGreaterThanOrEqual(before - 2000);
      expect(t).toBeLessThanOrEqual(Date.now() + 2000);

      const user = await repos.users.findUserById(SEED_USERS[0].id);
      expect(user?.createdAt).toMatch(ISO_UTC);
    });
  });
});
