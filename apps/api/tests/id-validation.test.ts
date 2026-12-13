import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { createApiApp } from '../src/app.ts';

// 与种子数据一致（测试不直接引用 packages/db）。
const SEED_PROJ1_ID = '44444444-4444-4444-8444-444444444401';
const SEED_REVIEW_DESIGN_ID = '77777777-7777-4777-8777-777777777702';
const MISSING_ID = '99999999-9999-4999-8999-999999999999';

/**
 * 编号入口校验：系统里的编号都是 UUID。路径上的编号格式不对按“不存在”回 404，
 * 请求体与查询里的编号格式不对回 400 并写明字段；PostgreSQL 下也不会因 uuid 列报错而回 500。
 */
describe('id validation at the API boundary', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  let pmo = '';

  const call = async (method: string, apiPath: string, body?: unknown) => {
    const headers: Record<string, string> = { Authorization: `Bearer ${pmo}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await app.request(`http://localhost:3000/api/v1${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as { code: string; message: string } };
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-id-validation-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'id-validation.sqlite'),
    });
    app = createApiApp(repos);
    const res = await app.request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pmo', password: 'Foliover@2026' }),
    });
    pmo = ((await res.json()) as { data: { sessionToken: string } }).data.sessionToken;
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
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
    expect((await call('PATCH', '/batches/abc', { name: 'x' })).status).toBe(404);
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

    expect((await call('PATCH', `/projects/${SEED_PROJ1_ID}`, { batchId: 'abc' })).status).toBe(
      400,
    );
    expect((await call('GET', '/tasks?assigneeId=abc')).status).toBe(400);
    expect((await call('GET', '/projects?batchId=abc')).status).toBe(400);
  });

  test('empty and null optional ids keep their meaning', async () => {
    // 空字符串的筛选等于不筛选
    expect((await call('GET', '/projects?batchId=')).status).toBe(200);
    // null 表示移出批次（项目原本就可以不在批次里）
    expect((await call('PATCH', `/projects/${SEED_PROJ1_ID}`, { batchId: null })).status).toBe(200);
  });
});
