/**
 * 接口测试不能引用 packages/db（一致性检查第 7 条），所以 apps/api/tests/support/seed.ts
 * 自己抄了一份种子编号与演示密码。这里对照种子数据本身，种子改了而测试那份没跟着改时立刻报错，
 * 不必等某个接口测试因为编号对不上而莫名失败。
 */
import { describe, expect, test } from 'bun:test';
import * as testSeed from '../../../apps/api/tests/support/seed.ts';
import {
  SEED_PROJECT_SET1_ID,
  SEED_DEMO_PASSWORD,
  SEED_EXPERT_GROUP_ID,
  SEED_MOCK_MODEL_ID,
  SEED_PROJ1_ID,
  SEED_PROJ2_ID,
  SEED_REVIEW_DESIGN_ID,
  SEED_REVIEW_INIT_ID,
  SEED_REVIEW_PRE_ACCEPT_ID,
  SEED_RUBRICS,
  SEED_USERS,
} from '../src/seed-data.ts';
import * as seedData from '../src/seed-data.ts';

describe('接口测试用的种子编号与种子数据一致', () => {
  test('用户编号、专家名单与演示密码', () => {
    const byUsername = Object.fromEntries(SEED_USERS.map((u) => [u.username, u.id]));
    expect(testSeed.SEED_USER_IDS).toEqual(byUsername as typeof testSeed.SEED_USER_IDS);
    const experts = Object.fromEntries(
      SEED_USERS.filter((u) => u.isExpert).map((u) => [u.username, u.id]),
    );
    expect(testSeed.SEED_EXPERT_IDS).toEqual(experts as typeof testSeed.SEED_EXPERT_IDS);
    expect([...testSeed.SEED_USERNAME_BY_ID]).toEqual(SEED_USERS.map((u) => [u.id, u.username]));
    expect(testSeed.SEED_PASSWORD).toBe(SEED_DEMO_PASSWORD);
  });

  test('评分模型、模型路由、项目、项目集与评审编号', () => {
    expect([
      testSeed.SEED_RUBRIC_INIT_ID,
      testSeed.SEED_RUBRIC_DESIGN_ID,
      testSeed.SEED_RUBRIC_GATE_ID,
    ]).toEqual(SEED_RUBRICS.map((r) => r.rubricId));
    expect([
      testSeed.SEED_BASELINE_INIT_ID,
      testSeed.SEED_BASELINE_DESIGN_ID,
      testSeed.SEED_BASELINE_GATE_ID,
    ]).toEqual(SEED_RUBRICS.map((r) => r.initialBaselineId));
    expect([
      testSeed.SEED_REVIEW_BASELINE_INIT_ID,
      testSeed.SEED_REVIEW_BASELINE_DESIGN_ID,
      testSeed.SEED_REVIEW_BASELINE_GATE_ID,
    ]).toEqual(SEED_RUBRICS.map((r) => r.reviewBaselineId));
    expect(testSeed.SEED_MOCK_MODEL_ID).toBe(SEED_MOCK_MODEL_ID);
    expect(testSeed.SEED_PROJ1_ID).toBe(SEED_PROJ1_ID);
    expect(testSeed.SEED_PROJ2_ID).toBe(SEED_PROJ2_ID);
    expect(testSeed.SEED_PROJECT_SET1_ID).toBe(SEED_PROJECT_SET1_ID);
    expect(testSeed.SEED_REVIEW_INIT_ID).toBe(SEED_REVIEW_INIT_ID);
    expect(testSeed.SEED_REVIEW_DESIGN_ID).toBe(SEED_REVIEW_DESIGN_ID);
    expect(testSeed.SEED_REVIEW_PRE_ACCEPT_ID).toBe(SEED_REVIEW_PRE_ACCEPT_ID);
    expect(testSeed.SEED_EXPERT_GROUP_ID).toBe(SEED_EXPERT_GROUP_ID);
  });

  test('「不存在的编号」确实不是任何种子编号', () => {
    const seedIds = new Set<string>(
      Object.entries(seedData)
        .filter(([name, value]) => name.endsWith('_ID') && typeof value === 'string')
        .map(([, value]) => value as string),
    );
    for (const u of SEED_USERS) seedIds.add(u.id);
    for (const r of SEED_RUBRICS) {
      seedIds.add(r.rubricId);
      seedIds.add(r.initialBaselineId);
      seedIds.add(r.reviewBaselineId);
    }
    expect(seedIds.has(testSeed.MISSING_ID)).toBe(false);
  });
});
