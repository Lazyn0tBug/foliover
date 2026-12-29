/**
 * 接口测试的共用工具：为一个测试文件建临时目录与库（SQLite，或 TEST_DB_DRIVER=postgres 时的临时 PG 库）、
 * 组装 Hono 应用，并提供登录、带令牌发请求、确认评审评分模型等常用步骤。
 *
 * 用法：
 *   let api: ApiHarness;
 *   beforeAll(async () => { api = await createApiHarness('tasks'); });
 *   afterAll(() => api.close());
 *   const pmo = await api.login('pmo');
 *   const res = await api.call(pmo, 'GET', '/reviews');
 *
 * 备份目录（BACKUP_DIR）与存储目录（STORAGE_ROOT）指到本文件的临时目录，close() 时还原，
 * 测试不会把备份与资料文件写进工作目录。
 * 需要测原始 HTTP 细节（Cookie、Origin、请求头）的测试直接用 api.app.request。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { expect } from 'bun:test';
import type { RepositoryContext } from '../../../../packages/domain/src/ports/repository-context.ts';
import { createTestRepositoryContext } from '../../../../packages/infrastructure/tests/support/test-repos.ts';
import { createApiApp } from '../../src/app.ts';
import { SEED_PASSWORD } from './seed.ts';
import { removeTempDir } from '../../../../packages/infrastructure/tests/support/temp-dir.ts';

/**
 * 测试请求用的源与同源头。`app.request` 只解析 URL 路径、不出网，端口不参与连接；
 * 集中放在这里是为了改端口时一处生效，不让 3000 散落在各测试文件里。
 */
export const TEST_PORT = '3000';
export const TEST_HOST = `localhost:${TEST_PORT}`;
export const TEST_ORIGIN = `http://${TEST_HOST}`;
export const API_BASE = `${TEST_ORIGIN}/api/v1`;
/** 同源的 Host 与 Origin 头，供校验 CSRF 的用例直接使用。 */
export const SAME_ORIGIN = { Host: TEST_HOST, Origin: TEST_ORIGIN };

export type ApiApp = ReturnType<typeof createApiApp>;

/** 统一响应体；非 JSON 的响应（如文件下载）读成 { code: '', data: null }。 */
export interface ApiEnvelope<T = any> {
  code: string;
  message: string;
  data: T;
  traceId: string;
}

export interface ApiResponse<T = any> {
  status: number;
  json: ApiEnvelope<T>;
}

export interface ApiHarness {
  readonly app: ApiApp;
  readonly repos: RepositoryContext;
  /** 本测试文件的临时目录（库文件、备份目录都在里面）。 */
  readonly tmpDir: string;
  /** 带 Bearer 令牌发请求；apiPath 以 / 开头、不含 /api/v1。token 为 null 时不带令牌。 */
  call<T = any>(
    token: string | null,
    method: string,
    apiPath: string,
    body?: unknown,
  ): Promise<ApiResponse<T>>;
  /** 登录并返回会话令牌；登录不成功时抛错（附状态码与响应内容）。 */
  login(username: string, password?: string): Promise<string>;
  /** 登录并返回令牌与登录响应里的用户信息。 */
  loginSession(username: string, password?: string): Promise<{ token: string; user: any }>;
  /** 开评前的确认：读评审基线的当前修订号 → 带修订号确认；返回确认后的数据。 */
  confirmReviewRubric(token: string, reviewId: string): Promise<any>;
  /** 关库（PG 临时库一并删除）、删临时目录、还原 BACKUP_DIR 与 STORAGE_ROOT。 */
  close(): Promise<void>;
}

export interface ApiHarnessOptions {
  /** 给应用用的仓储包一层（如计数代理）；api.repos 仍是未包装的原仓储。 */
  wrapRepos?: (repos: RepositoryContext) => RepositoryContext;
}

export async function createApiHarness(
  name: string,
  options: ApiHarnessOptions = {},
): Promise<ApiHarness> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `foliover-${name}-`));
  const prevBackupDir = process.env.BACKUP_DIR;
  process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
  const prevStorageRoot = process.env.STORAGE_ROOT;
  process.env.STORAGE_ROOT = path.join(tmpDir, 'storage');

  const repos = await createTestRepositoryContext(path.join(tmpDir, `${name}.sqlite`));
  const app = createApiApp(options.wrapRepos ? options.wrapRepos(repos) : repos);

  const call: ApiHarness['call'] = async (token, method, apiPath, body) => {
    const headers: Record<string, string> = {};
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await app.request(`${API_BASE}${apiPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text.startsWith('{')
      ? (JSON.parse(text) as ApiEnvelope)
      : { code: '', message: '', data: null, traceId: '' };
    return { status: res.status, json };
  };

  const loginSession: ApiHarness['loginSession'] = async (username, password = SEED_PASSWORD) => {
    const res = await app.request(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (res.status !== 200) {
      throw new Error(`Login failed for ${username}: ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as ApiEnvelope<{ sessionToken: string; user: any }>;
    return { token: json.data.sessionToken, user: json.data.user };
  };

  return {
    app,
    repos,
    tmpDir,
    call,
    loginSession,
    login: async (username, password) => (await loginSession(username, password)).token,
    async confirmReviewRubric(token, reviewId) {
      const current = await call(token, 'GET', `/reviews/${reviewId}/rubric`);
      expect(current.status).toBe(200);
      const res = await call(token, 'POST', `/reviews/${reviewId}/rubric/confirm`, {
        revision: current.json.data.baseline.revision,
      });
      expect(res.status).toBe(200);
      expect(res.json.data.baseline.confirmation.current).toBe(true);
      return res.json.data;
    },
    async close() {
      await repos.maintenance.close();
      if (prevBackupDir === undefined) delete process.env.BACKUP_DIR;
      else process.env.BACKUP_DIR = prevBackupDir;
      if (prevStorageRoot === undefined) delete process.env.STORAGE_ROOT;
      else process.env.STORAGE_ROOT = prevStorageRoot;
      removeTempDir(tmpDir);
    },
  };
}
