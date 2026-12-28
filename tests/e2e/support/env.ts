/**
 * 端到端测试环境：临时目录与数据库（含种子数据），在随机端口启动接口服务，七个种子账号各自登录；
 * close() 停服务、关库、恢复存储与备份目录的环境变量、删临时目录。种子账号与种子数据的编号也在这里。
 */
import { expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createTestRepositoryContext } from '../../../packages/infrastructure/tests/support/test-repos.ts';
import { createApiApp } from '../../../apps/api/src/app.ts';
import { CookieHttpClient } from './http-client.ts';
import { removeTempDir } from '../../../packages/infrastructure/tests/support/temp-dir.ts';

export const USER_IDS = {
  admin: '11111111-1111-4111-8111-111111111101', // SYS_ADMIN, IND_GOV
  pmo: '11111111-1111-4111-8111-111111111102', // BIZ_ADMIN, IND_GOV
  zhang_arch: '11111111-1111-4111-8111-111111111103', // EXPERT, IND_FIN
  li_sec: '11111111-1111-4111-8111-111111111104', // EXPERT, IND_ENERGY
  wang_qa: '11111111-1111-4111-8111-111111111105', // EXPERT, IND_GOV
  zhao_mfg: '11111111-1111-4111-8111-111111111106', // EXPERT, IND_MFG
  chen_dev: '11111111-1111-4111-8111-111111111107', // USER, IND_MFG
};

export const SEEDED = {
  proj1Id: '44444444-4444-4444-8444-444444444401',
  projectSet1Id: '66666666-6666-4666-8666-666666666601',
  /** 种子评分模型的初始基线（已确认，可选用） */
  baselineInitId: '33333333-3333-4333-8333-333333333321',
  baselineDesignHybridId: '33333333-3333-4333-8333-333333333322',
  baselineGateReleaseId: '33333333-3333-4333-8333-333333333323',
};

export interface E2eEnv {
  repos: RepositoryContext;
  baseUrl: string;
  clients: Record<'admin' | 'pmo' | 'zhang' | 'li' | 'wang' | 'chen' | 'zhao', CookieHttpClient>;
  close(): Promise<void>;
}

/** 每个端到端测试文件在 beforeAll 里调一次，afterAll 里调 close()。 */
export async function startE2eEnv(): Promise<E2eEnv> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-e2e-'));
  const prevStorage = process.env.STORAGE_ROOT;
  const prevBackup = process.env.BACKUP_DIR;
  process.env.STORAGE_ROOT = path.join(tmpDir, 'artifacts');
  process.env.BACKUP_DIR = path.join(tmpDir, 'backups');

  const dbPath = path.join(tmpDir, 'e2e.sqlite');
  const repos = await createTestRepositoryContext(dbPath);
  const app = createApiApp(repos);
  const server = Bun.serve({ port: 0, fetch: app.fetch });
  const baseUrl = `http://127.0.0.1:${server.port}`;

  const clients = {
    admin: new CookieHttpClient(baseUrl),
    pmo: new CookieHttpClient(baseUrl),
    zhang: new CookieHttpClient(baseUrl),
    li: new CookieHttpClient(baseUrl),
    wang: new CookieHttpClient(baseUrl),
    chen: new CookieHttpClient(baseUrl),
    zhao: new CookieHttpClient(baseUrl),
  };
  expect((await clients.admin.login('admin', 'Foliover@2026')).status).toBe(200);
  expect((await clients.pmo.login('pmo', 'Foliover@2026')).status).toBe(200);
  expect((await clients.zhang.login('zhang_arch', 'Foliover@2026')).status).toBe(200);
  expect((await clients.li.login('li_sec', 'Foliover@2026')).status).toBe(200);
  expect((await clients.wang.login('wang_qa', 'Foliover@2026')).status).toBe(200);
  expect((await clients.chen.login('chen_dev', 'Foliover@2026')).status).toBe(200);
  expect((await clients.zhao.login('zhao_mfg', 'Foliover@2026')).status).toBe(200);

  return {
    repos,
    baseUrl,
    clients,
    async close() {
      server.stop(true);
      await repos.maintenance.close();
      if (prevStorage === undefined) delete process.env.STORAGE_ROOT;
      else process.env.STORAGE_ROOT = prevStorage;
      if (prevBackup === undefined) delete process.env.BACKUP_DIR;
      else process.env.BACKUP_DIR = prevBackup;
      removeTempDir(tmpDir);
    },
  };
}
