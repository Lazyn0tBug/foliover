import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { MISSING_ID, SEED_PROJ1_ID, SEED_REVIEW_DESIGN_ID } from './support/seed.ts';

/**
 * 编号入口校验：系统里的编号都是 UUID。路径上的编号格式不对按“不存在”回 404，
 * 请求体与查询里的编号格式不对回 400 并写明字段；PostgreSQL 下也不会因 uuid 列报错而回 500。
 */
describe('id validation at the API boundary', () => {
  let api: ApiHarness;
  let pmo = '';

  const call = (method: string, apiPath: string, body?: unknown) =>
    api.call(pmo, method, apiPath, body);

  beforeAll(async () => {
    api = await createApiHarness('id-validation');
    pmo = await api.login('pmo');
  });

  afterAll(async () => {
    await api.close();
  });

  test('malformed path ids are 404, like missing records', async () => {
    for (const p of [
      '/projects/abc',
      '/reviews/abc',
      '/tasks/abc',
      '/executions/abc',
      '/rubrics/abc',
      '/activities/abc',
      '/dashboard/projects/abc',
    ]) {
      const res = await call('GET', p);
      expect(res.status, p).toBe(404);
      expect(res.json.code).toBe('NOT_FOUND');
    }
    expect((await call('PATCH', '/project-sets/abc', { name: 'x' })).status).toBe(404);
    expect((await call('POST', '/notifications/abc/read')).status).toBe(404);
    // 格式对但不存在，仍由用例层回 404
    expect((await call('GET', `/projects/${MISSING_ID}`)).status).toBe(404);
  });

  test('malformed ids in bodies and queries are 400 and name the field', async () => {
    const preview = await call('POST', '/tasks/dispatch/preview', {
      sourceRef: { type: 'REVIEW', id: 'abc' },
      params: { expertsPerProject: 2 },
    });
    expect(preview.status).toBe(400);
    expect(preview.json.message).toContain('sourceRef.id');

    const members = await call('PUT', `/projects/${SEED_PROJ1_ID}/members`, {
      members: [{ userId: 'abc' }],
    });
    expect(members.status).toBe(400);

    const reviewProjects = await call('PUT', `/reviews/${SEED_REVIEW_DESIGN_ID}/projects`, {
      projectIds: ['abc'],
    });
    expect(reviewProjects.status).toBe(400);
    expect(reviewProjects.json.message).toContain('项目编号格式无效');

    // 编号列表只收字符串
    expect(
      (await call('PUT', `/reviews/${SEED_REVIEW_DESIGN_ID}/projects`, { projectIds: [1] })).status,
    ).toBe(400);

    expect(
      (await call('PATCH', `/projects/${SEED_PROJ1_ID}`, { projectSetId: 'abc' })).status,
    ).toBe(400);
    expect((await call('GET', '/tasks?assigneeId=abc')).status).toBe(400);
    expect((await call('GET', '/projects?projectSetId=abc')).status).toBe(400);
  });

  test('empty and null optional ids keep their meaning', async () => {
    // 空字符串的筛选等于不筛选
    expect((await call('GET', '/projects?projectSetId=')).status).toBe(200);
    // 每个项目必属一个项目集：null 不能移出，回 400
    expect((await call('PATCH', `/projects/${SEED_PROJ1_ID}`, { projectSetId: null })).status).toBe(
      400,
    );
  });
});
