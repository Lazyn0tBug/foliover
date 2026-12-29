import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'pathe';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { SEED_PROJ1_ID, SEED_PROJ2_ID } from './support/seed.ts';

const PDF = (text: string) => new TextEncoder().encode(`%PDF-1.7\n${text}\n%%EOF`);

describe('project materials: provide, versions, clean-up and download', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;
  let lead: string;
  let expert: string;
  let admin: string;

  beforeAll(async () => {
    api = await createApiHarness('materials');
    [pmo, chen, lead, expert, admin] = await Promise.all(
      ['pmo', 'chen_dev', 'zhou_lead', 'wang_qa', 'admin'].map((u) => api.login(u)),
    );
  });

  afterAll(async () => {
    await api.close();
  });

  const list = (token: string, projectId = SEED_PROJ1_ID) =>
    api.call(token, 'GET', `/projects/${projectId}/materials`);

  async function provide(
    token: string,
    fields: Record<string, string>,
    file?: { bytes: Uint8Array; name: string },
    projectId = SEED_PROJ1_ID,
  ) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    if (file) form.set('file', new File([file.bytes as Uint8Array<ArrayBuffer>], file.name));
    const res = await api.app.request(`${API_BASE}/projects/${projectId}/materials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    return { status: res.status, json: (await res.json()) as any };
  }

  const group = (data: any, kindCode: string) =>
    (data.groups as any[]).find((g) => g.kindCode === kindCode);

  test('who can see and who can submit which materials', async () => {
    const mine = await list(chen);
    expect(mine.status).toBe(200);
    expect(mine.json.data.groups).toEqual([]);
    const kinds = (mine.json.data.submittableKinds as any[]).map((k) => k.code);
    expect(kinds).toContain('SYSTEM_DESIGN');
    expect(kinds).not.toContain('AUDIT_RESULT');
    expect(mine.json.data.limits.maxSizeMb).toBe(50);

    expect((await list(pmo)).json.data.submittableKinds.map((k: any) => k.code)).toContain(
      'AUDIT_RESULT',
    );
    expect((await list(lead)).status).toBe(200);
    // 专家在线下看材料，系统管理员不看业务内容
    expect((await list(expert)).status).toBe(404);
    expect((await list(admin)).status).toBe(404);

    const leaderUpload = await provide(lead, {
      materialKindCode: 'SYSTEM_DESIGN',
      form: 'LINK',
      url: 'https://x.example/a',
    });
    expect(leaderUpload.status).toBe(403);
    const memberAudit = await provide(chen, {
      materialKindCode: 'AUDIT_RESULT',
      form: 'LINK',
      url: 'https://x.example/b',
    });
    expect(memberAudit.status).toBe(403);
    expect(memberAudit.json.message).toContain('由业务管理员提供');
  });

  test('copies coexist, updates make new versions, the newest is the baseline', async () => {
    const first = await provide(
      chen,
      { materialKindCode: 'SYSTEM_DESIGN', form: 'FILE', note: '上册' },
      { bytes: PDF('design v1'), name: '系统设计说明书（上册）.pdf' },
    );
    expect(first.status).toBe(200);
    let g = group(first.json.data, 'SYSTEM_DESIGN');
    expect(g.copies).toHaveLength(1);
    const copy = g.copies[0];
    expect(copy.latest).toMatchObject({
      versionNo: 1,
      title: '系统设计说明书（上册）',
      form: 'FILE',
      fileName: '系统设计说明书（上册）.pdf',
      mimeType: 'application/pdf',
      uploadedByName: expect.any(String),
    });

    const second = await provide(chen, {
      materialKindCode: 'SYSTEM_DESIGN',
      form: 'LINK',
      title: '系统设计说明书（下册）',
      url: 'https://docs.example.com/design-part2',
    });
    expect(second.status).toBe(200);
    expect(group(second.json.data, 'SYSTEM_DESIGN').copies).toHaveLength(2);

    const updated = await provide(
      chen,
      { form: 'FILE', seriesId: copy.seriesId },
      { bytes: PDF('design v2'), name: 'design-v2.pdf' },
    );
    expect(updated.status).toBe(200);
    g = group(updated.json.data, 'SYSTEM_DESIGN');
    const again = g.copies.find((c: any) => c.seriesId === copy.seriesId);
    expect(again.latest.versionNo).toBe(2);
    // 更新时不填名称，沿用这一份原来的名称
    expect(again.latest.title).toBe('系统设计说明书（上册）');
    expect(again.versions.map((v: any) => v.versionNo)).toEqual([2, 1]);

    // 下载：文件原样取回，链接没有文件
    const file = await api.app.request(
      `${API_BASE}/projects/${SEED_PROJ1_ID}/materials/${copy.latest.id}/file`,
      { headers: { Authorization: `Bearer ${lead}` } },
    );
    expect(file.status).toBe(200);
    expect(new TextDecoder().decode(await file.arrayBuffer())).toContain('design v1');
    expect(file.headers.get('Content-Disposition')).toContain(encodeURIComponent('系统设计说明书'));
    const link = g.copies.find((c: any) => c.latest.form === 'LINK');
    const noFile = await api.call(
      chen,
      'GET',
      `/projects/${SEED_PROJ1_ID}/materials/${link.latest.id}/file`,
    );
    expect(noFile.status).toBe(400);
    expect(
      (await api.call(expert, 'GET', `/projects/${SEED_PROJ1_ID}/materials/${copy.latest.id}/file`))
        .status,
    ).toBe(404);

    // 别的项目的资料不能在这个项目下更新
    const cross = await provide(
      chen,
      { form: 'LINK', url: 'https://x.example/c', seriesId: copy.seriesId },
      undefined,
      SEED_PROJ2_ID,
    );
    expect(cross.status).toBe(404);
  });

  test('files are checked; the size limit is a system setting', async () => {
    const exe = await provide(
      chen,
      { materialKindCode: 'SYSTEM_DESIGN', form: 'FILE' },
      { bytes: new Uint8Array([0x4d, 0x5a, 0, 0]), name: 'tool.exe' },
    );
    expect(exe.status).toBe(400);
    const fake = await provide(
      chen,
      { materialKindCode: 'SYSTEM_DESIGN', form: 'FILE' },
      { bytes: new TextEncoder().encode('not a pdf'), name: 'fake.pdf' },
    );
    expect(fake.status).toBe(400);
    const badLink = await provide(chen, {
      materialKindCode: 'SYSTEM_DESIGN',
      form: 'LINK',
      url: 'ftp://x',
    });
    expect(badLink.status).toBe(400);
    const wps = await provide(
      chen,
      { materialKindCode: 'REQUIREMENTS', form: 'FILE' },
      { bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]), name: '需求规格.wps' },
    );
    expect(wps.status).toBe(200);

    const set = await api.call(admin, 'PUT', '/admin/configs/material.maxSizeMb', {
      value: 0.0001,
    });
    expect(set.status).toBe(200);
    const big = await provide(
      chen,
      { materialKindCode: 'SYSTEM_DESIGN', form: 'FILE' },
      { bytes: PDF('x'.repeat(500)), name: 'big.pdf' },
    );
    expect(big.status).toBe(413);
    await api.call(admin, 'PUT', '/admin/configs/material.maxSizeMb', { value: 50 });
  });

  test('clean-up deletes records and files no other material still uses', async () => {
    const bytes = PDF('shared content');
    const p1 = await provide(
      chen,
      { materialKindCode: 'APPLICATION', form: 'FILE' },
      { bytes, name: '申报书.pdf' },
    );
    const p2 = await provide(
      chen,
      { materialKindCode: 'APPLICATION', form: 'FILE' },
      { bytes, name: '申报书.pdf' },
      SEED_PROJ2_ID,
    );
    const c1 = group(p1.json.data, 'APPLICATION').copies[0];
    const c2 = group(p2.json.data, 'APPLICATION').copies[0];
    const diskPath = (m: any) => {
      const found = fs.readdirSync(path.join(api.tmpDir, 'storage', 'materials'), {
        recursive: true,
      });
      return found.some((f) => String(f).includes(m));
    };
    const checksum = (await api.repos.materials.findMaterial(c1.latest.id))!.checksum!;
    expect((await api.repos.materials.findMaterial(c2.latest.id))!.checksum).toBe(checksum);
    expect(diskPath(checksum)).toBe(true);

    // 清理项目一的这一份：项目二还在用同一个文件，文件保留
    const r1 = await api.call(
      chen,
      'POST',
      `/projects/${SEED_PROJ1_ID}/materials/${c1.latest.id}/remove`,
      {
        scope: 'COPY',
      },
    );
    expect(r1.status).toBe(200);
    expect(group(r1.json.data, 'APPLICATION')).toBeUndefined();
    expect(diskPath(checksum)).toBe(true);
    const r2 = await api.call(
      pmo,
      'POST',
      `/projects/${SEED_PROJ2_ID}/materials/${c2.latest.id}/remove`,
      {
        scope: 'VERSION',
      },
    );
    expect(r2.status).toBe(200);
    expect(diskPath(checksum)).toBe(false);

    // 清理最新版本：上一个版本成为这一份的最新版本
    const design = group((await list(chen)).json.data, 'SYSTEM_DESIGN');
    const twoVersions = design.copies.find((c: any) => c.versions.length === 2);
    const r3 = await api.call(
      chen,
      'POST',
      `/projects/${SEED_PROJ1_ID}/materials/${twoVersions.latest.id}/remove`,
      {
        scope: 'VERSION',
      },
    );
    const left = group(r3.json.data, 'SYSTEM_DESIGN').copies.find(
      (c: any) => c.seriesId === twoVersions.seriesId,
    );
    expect(left.latest.versionNo).toBe(1);

    // 项目人员不能清理业务管理员提供的材料；审计留痕
    const audit = await provide(pmo, {
      materialKindCode: 'AUDIT_RESULT',
      form: 'LINK',
      url: 'https://x.example/audit',
    });
    const auditCopy = group(audit.json.data, 'AUDIT_RESULT').copies[0];
    const refused = await api.call(
      chen,
      'POST',
      `/projects/${SEED_PROJ1_ID}/materials/${auditCopy.latest.id}/remove`,
      {
        scope: 'COPY',
      },
    );
    expect(refused.status).toBe(403);
    const logs = await api.call(pmo, 'GET', '/admin/audit-logs?action=MATERIAL_REMOVED');
    expect(logs.status).toBe(200);
  });
});
