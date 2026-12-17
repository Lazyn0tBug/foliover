import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import postgres from 'postgres';
import { SEED_REVIEW_DESIGN_ID } from '../../db/src/seed-data.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import { createTestRepositoryContext, pgTestDatabaseUrl } from './support/test-repos.ts';

/**
 * 只在设置了 TEST_PG_URL（有建库权限的连接，见 support/test-repos.ts）时运行：
 * 检查 jsonb 列写入后在库里是对象（不是双重编码的字符串），顶层是字符串的系统参数能原样读回。
 * 不论 TEST_DB_DRIVER 是什么，这里都固定用 PostgreSQL 临时库，专门覆盖两种数据库行为不同的地方。
 */
const url = process.env.TEST_PG_URL;

describe.skipIf(!url)('PostgreSQL jsonb 读写', () => {
  let repos: RepositoryContext;
  let raw: ReturnType<typeof postgres>;

  beforeAll(async () => {
    repos = await createTestRepositoryContext('', { driver: 'postgres' });
    raw = postgres(pgTestDatabaseUrl(repos), { max: 1, onnotice: () => {} });
  });

  afterAll(async () => {
    await raw?.end();
    await repos?.maintenance.close();
  });

  test('按补丁更新的 JSON 列在库里是对象或数组，读回与写入一致', async () => {
    const params = { expertsPerProject: 2, maxProjectsPerExpert: 3 };
    const materials = [{ name: '方案.pdf', fileId: 'f1' }];
    await repos.reviews.updateReview(SEED_REVIEW_DESIGN_ID, {
      dispatchParams: params as never,
      materials: materials as never,
    });
    const [row] = await raw<{ d: string; m: string }[]>`
      SELECT jsonb_typeof(dispatch_params_json) AS d, jsonb_typeof(materials_json) AS m
        FROM review WHERE id = ${SEED_REVIEW_DESIGN_ID}`;
    expect(row).toEqual({ d: 'object', m: 'array' });
    const review = await repos.reviews.findReviewById(SEED_REVIEW_DESIGN_ID);
    expect(review?.dispatchParams).toEqual(params as never);
    expect(review?.materials).toEqual(materials as never);
  });

  test('顶层是字符串的系统参数原样读回', async () => {
    await repos.systemConfig.upsertConfig('test.pgStringValue', '2026-12-17T03:00:00.000Z', null);
    expect(await repos.systemConfig.getConfigValue<string>('test.pgStringValue', '')).toBe(
      '2026-12-17T03:00:00.000Z',
    );
  });
});
