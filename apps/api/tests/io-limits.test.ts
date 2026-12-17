import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import ExcelJS from 'exceljs';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../../packages/infrastructure/src/repositories/factory.ts';
import { pgDumpInvocation } from '../../../packages/infrastructure/src/repositories/pg/pg-dump.ts';
import {
  inspectZipDirectory,
  loadXlsxWorkbook,
  XLSX_LIMITS,
} from '../../../packages/infrastructure/src/xlsx-guard.ts';
import { createApiApp } from '../src/app.ts';
import { JSON_BODY_MAX_BYTES, uploadFileMaxBytes } from '../src/body-limits.ts';

const BASE = 'http://localhost:3000/api/v1';
const SAME_ORIGIN = { Host: 'localhost:3000', Origin: 'http://localhost:3000' };
const MB = 1024 * 1024;

async function workbook(build: (wb: ExcelJS.Workbook) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Excel 上传防护', () => {
  test('正常的 .xlsx 可以载入；zip 目录统计不解压', async () => {
    const buf = await workbook((wb) => wb.addWorksheet('表').addRow(['a', 'b']));
    const info = inspectZipDirectory(buf);
    expect(info.entries).toBeGreaterThan(3);
    expect(info.uncompressedBytes).toBeGreaterThan(0);
    const wb = await loadXlsxWorkbook(buf);
    expect(wb.worksheets[0].getCell('A1').value).toBe('a');
  });

  test('不是 zip、被截断、改了扩展名的文本：都回「不是有效的 .xlsx」', async () => {
    await expect(loadXlsxWorkbook(Buffer.from('username,name\nx,y'))).rejects.toThrow(
      '不是有效的 .xlsx',
    );
    const buf = await workbook((wb) => wb.addWorksheet('表').addRow(['a']));
    await expect(loadXlsxWorkbook(buf.subarray(0, buf.length - 30))).rejects.toThrow(
      '不是有效的 .xlsx',
    );
  });

  test('解压后过大（压缩炸弹）在解压前拒绝', async () => {
    const buf = Buffer.from(await workbook((wb) => wb.addWorksheet('表').addRow(['a'])));
    // 把中央目录里第一个文件的「解压后大小」改成 300 MB，模拟压缩炸弹
    const dir = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    buf.writeUInt32LE(300 * MB, dir + 24);
    await expect(loadXlsxWorkbook(buf)).rejects.toThrow('解压后过大');
  });

  test('行数或工作表数超出上限时拒绝，并说明是哪张表', async () => {
    const tooManyRows = await workbook((wb) => {
      const ws = wb.addWorksheet('评分表');
      for (let i = 0; i <= XLSX_LIMITS.maxRows; i++) ws.addRow([i]);
    });
    await expect(loadXlsxWorkbook(tooManyRows)).rejects.toThrow('工作表「评分表」行数过多');

    const tooManySheets = await workbook((wb) => {
      for (let i = 0; i <= XLSX_LIMITS.maxSheets; i++) wb.addWorksheet(`S${i}`).addRow([i]);
    });
    await expect(loadXlsxWorkbook(tooManySheets)).rejects.toThrow('工作表过多');
  });
});

describe('pg_dump 口令不上命令行', () => {
  test('连接串里的口令改放 PGPASSWORD，命令行只留去掉口令的连接串', () => {
    const inv = pgDumpInvocation(
      'postgres://app:p%40ss%3Aw0rd@db.local:5432/core?sslmode=require',
      '/backups/x.dump',
    );
    expect(inv.env).toEqual({ PGPASSWORD: 'p@ss:w0rd' });
    expect(inv.args).toEqual([
      '-Fc',
      '-f',
      '/backups/x.dump',
      '--dbname',
      'postgres://app@db.local:5432/core?sslmode=require',
    ]);
    expect(inv.args.join(' ')).not.toContain('w0rd');
  });

  test('没有口令或不是 URL 写法时原样传给 pg_dump', () => {
    expect(pgDumpInvocation('postgres://postgres@localhost:55432/fv', 'f').env).toEqual({});
    expect(pgDumpInvocation('host=db dbname=core', 'f').args.at(-1)).toBe('host=db dbname=core');
  });
});

describe('请求体大小限制', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let app: ReturnType<typeof createApiApp>;
  let adminToken: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-io-limits-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'test.sqlite'),
    });
    app = createApiApp(repos);
    const res = await app.request(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Foliover@2026' }),
    });
    adminToken = ((await res.json()) as { data: { sessionToken: string } }).data.sessionToken;
  });

  afterAll(async () => {
    await repos.maintenance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('JSON 请求体超过上限回 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await app.request(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'x', password: 'y'.repeat(JSON_BODY_MAX_BYTES) }),
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as { code: string }).code).toBe('PAYLOAD_TOO_LARGE');
  });

  test('单文件上限取管理员配置 upload.maxSizeMb，超出回 413', async () => {
    expect(await uploadFileMaxBytes(repos)).toBe(50 * MB);
    const set = await app.request(`${BASE}/admin/configs/upload.maxSizeMb`, {
      method: 'PUT',
      headers: {
        ...SAME_ORIGIN,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ value: 1 }),
    });
    expect(set.status).toBe(200);
    expect(await uploadFileMaxBytes(repos)).toBe(1 * MB);

    const form = new FormData();
    form.set('file', new File([Buffer.alloc(2 * MB)], 'users.xlsx'));
    const res = await app.request(`${BASE}/admin/users/import`, {
      method: 'POST',
      headers: { ...SAME_ORIGIN, Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    expect(res.status).toBe(413);
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe('PAYLOAD_TOO_LARGE');
    expect(body.message).toContain('1 MB');
  });
});
