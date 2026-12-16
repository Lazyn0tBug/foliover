import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { RepositoryContext } from '../../packages/domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../../packages/infrastructure/src/repositories/factory.ts';
import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  ItemScoreDTO,
} from '../../packages/rubric-core/src/hybrid-types.ts';
import { createApiApp } from '../../apps/api/src/app.ts';
import { runWorkerTick } from '../../apps/worker/src/worker.ts';

interface ApiEnvelope<T = any> {
  code: string;
  message: string;
  data: T;
  traceId: string;
}

class CookieHttpClient {
  private cookiePair = '';
  public lastSetCookie = '';
  public bearerToken = '';

  constructor(private readonly baseUrl: string) {}

  private originUrl(): string {
    return new URL(this.baseUrl).origin;
  }

  async requestRaw(
    apiPath: string,
    init: {
      method?: string;
      headers?: Record<string, string>;
      body?: any;
      authMode?: 'cookie' | 'bearer' | 'none';
      omitDefaultOrigin?: boolean;
    } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      ...init.headers,
    };
    const method = init.method ?? 'GET';
    const isMutating =
      method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
    if (isMutating && !init.omitDefaultOrigin && !headers.Origin && !headers.Referer) {
      headers.Origin = this.originUrl();
    }
    const mode = init.authMode ?? 'cookie';
    if (mode === 'cookie' && this.cookiePair) {
      headers.Cookie = this.cookiePair;
    } else if (mode === 'bearer' && this.bearerToken) {
      headers.Authorization = `Bearer ${this.bearerToken}`;
    }

    const res = await fetch(`${this.baseUrl}${apiPath}`, {
      method,
      headers,
      body: init.body,
    });

    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      this.lastSetCookie = setCookie;
      const firstPart = setCookie.split(';')[0]?.trim() ?? '';
      if (firstPart.startsWith('foliover_session=')) {
        const val = firstPart.slice('foliover_session='.length);
        this.cookiePair = val ? firstPart : '';
      }
    }
    return res;
  }

  async json<T = any>(
    apiPath: string,
    init: {
      method?: string;
      jsonBody?: unknown;
      headers?: Record<string, string>;
      authMode?: 'cookie' | 'bearer' | 'none';
      omitDefaultOrigin?: boolean;
    } = {},
  ): Promise<{ status: number; body: ApiEnvelope<T>; res: Response }> {
    const headers: Record<string, string> = { ...init.headers };
    let body: string | undefined;
    if (init.jsonBody !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(init.jsonBody);
    }
    const res = await this.requestRaw(apiPath, {
      method: init.method ?? (init.jsonBody !== undefined ? 'POST' : 'GET'),
      headers,
      body,
      authMode: init.authMode,
      omitDefaultOrigin: init.omitDefaultOrigin,
    });
    const parsed = (await res.json()) as ApiEnvelope<T>;
    return { status: res.status, body: parsed, res };
  }

  async login(
    username: string,
    password: string,
  ): Promise<{ status: number; body: ApiEnvelope<any>; res: Response }> {
    const r = await this.json('/api/v1/auth/login', {
      method: 'POST',
      jsonBody: { username, password },
      authMode: 'none',
    });
    if (r.status === 200 && r.body.data?.sessionToken) {
      this.bearerToken = r.body.data.sessionToken;
    }
    return r;
  }
}

/**
 * Deterministically builds valid heterogeneous SubmissionResponsesDTO for any HybridRubricSchemaDTO:
 * - SCORE items sum cleanly to `targetTotal` in steps of `rubric.scoreStep`
 * - PASS_FAIL items respect `passFailOverride` or `defaultPass`
 * - THRESHOLD items respect `thresholdOverride` or passing threshold value
 * - TEXT items fill non-empty qualitative opinions
 */
/**
 * 按 3.0 评分模型为一位专家生成打分：非加分的计分项凑出 targetTotal（默认满分的 90%），
 * 加分项给 0，通过项默认通过，意见项填写意见；客观项不由专家填写，跳过。
 */
function buildExpertScoreForRubric(
  rubric: HybridRubricSchemaDTO,
  opts: {
    targetTotal?: number;
    defaultPass?: boolean;
    passFailOverrides?: Record<string, boolean>;
  } = {},
): Pick<ExpertScoreDTO, 'items'> {
  const step = rubric.scoreStep || 0.5;
  const scoreItems: Array<{
    itemId: string;
    title: string;
    maxScore: number;
    ratio: number;
    units: number;
    maxUnits: number;
  }> = [];
  let totalMaxScore = 0;

  for (const dim of rubric.dimensions) {
    for (const it of dim.items) {
      if (it.scoring.method === 'EXPERT_SCORE' && !it.bonus) {
        const ms = it.scoring.maxScore;
        totalMaxScore += ms;
        scoreItems.push({
          itemId: it.itemId,
          title: it.title,
          maxScore: ms,
          ratio: it.scoring.requireCommentBelowRatio ?? 0.8,
          units: 0,
          maxUnits: Math.round(ms / step),
        });
      }
    }
  }

  const targetScore = Math.min(totalMaxScore, Math.max(0, opts.targetTotal ?? totalMaxScore * 0.9));
  const targetUnits = Math.round(targetScore / step);
  const totalMaxUnits = Math.max(1, Math.round(totalMaxScore / step));

  let assigned = 0;
  for (const si of scoreItems) {
    const share = Math.min(si.maxUnits, Math.floor((targetUnits * si.maxUnits) / totalMaxUnits));
    si.units = share;
    assigned += share;
  }
  let idx = 0;
  while (assigned < targetUnits && scoreItems.length > 0 && idx < scoreItems.length * 400) {
    const si = scoreItems[idx % scoreItems.length];
    if (si.units < si.maxUnits) {
      si.units += 1;
      assigned += 1;
    }
    idx++;
  }
  while (assigned > targetUnits && scoreItems.length > 0 && idx < scoreItems.length * 400) {
    const si = scoreItems[idx % scoreItems.length];
    if (si.units > 0) {
      si.units -= 1;
      assigned -= 1;
    }
    idx++;
  }

  const scoreById = new Map(scoreItems.map((s) => [s.itemId, s] as const));
  const items: ItemScoreDTO[] = [];

  for (const dim of rubric.dimensions) {
    for (const it of dim.items) {
      const m = it.scoring;
      if (m.method === 'EXPERT_SCORE') {
        if (it.bonus) {
          items.push({ itemId: it.itemId, score: 0, comment: '本轮不加分。' });
          continue;
        }
        const s = scoreById.get(it.itemId)!;
        const val = Number((s.units * step).toFixed(2));
        const needsComment = val < s.maxScore * s.ratio;
        items.push({
          itemId: it.itemId,
          score: val,
          comment: needsComment
            ? `E2E 扣分整改意见：${it.title}需补充量化佐证`
            : '设计方案清晰可行。',
        });
      } else if (m.method === 'EXPERT_PASS') {
        const passed = opts.passFailOverrides?.[it.itemId] ?? opts.defaultPass ?? true;
        items.push({
          itemId: it.itemId,
          passed,
          comment: passed ? '红线核查通过。' : `E2E 不通过说明：${it.title}未达标`,
        });
      } else if (m.method === 'EXPERT_COMMENT') {
        items.push({
          itemId: it.itemId,
          comment: `E2E 定性建议（${it.title}）：建议补充灰度回滚观测指标。`,
        });
      }
      // OBJECTIVE：由录入人录入，专家不填
    }
  }

  return { items };
}

// v6：评审项经「评审」创建（每个评审一项），材料与依赖再经 PATCH /activities 设置
/** 生成分派预案并原样确认：候选人即给定专家，每个项目的人数等于专家数。 */
async function dispatchReviewTasks(
  client: CookieHttpClient,
  reviewId: string,
  experts: string[],
): Promise<void> {
  const preview = await client.json<any>('/api/v1/tasks/dispatch/preview', {
    jsonBody: {
      sourceRef: { type: 'REVIEW', id: reviewId },
      candidateUserIds: experts,
      params: { expertsPerProject: experts.length, maxProjectsPerExpert: null },
    },
  });
  expect(preview.status).toBe(200);
  expect(preview.body.data.unfilledProjectIds).toEqual([]);
  const plan = preview.body.data;
  const confirm = await client.json('/api/v1/tasks/dispatch/confirm', {
    jsonBody: {
      plan: {
        sourceRef: plan.sourceRef,
        params: plan.params,
        projectIds: plan.projectIds,
        tasks: plan.tasks.map((t: any) => ({
          assigneeUserId: t.assigneeUserId,
          projectIds: t.projectIds,
        })),
      },
    },
  });
  expect(confirm.status).toBe(200);
}

/** v7.4：业务管理员打开评审的评分模型即取得修改锁；修改、导入、对话与确认都要先持有 */
async function openReviewRubric(client: CookieHttpClient, reviewId: string): Promise<any> {
  const opened = await client.json<any>(`/api/v1/reviews/${reviewId}/rubric/lock`, {
    method: 'POST',
  });
  expect(opened.status).toBe(200);
  expect(opened.body.data.editLock.heldByMe).toBe(true);
  return opened.body.data;
}

/** v7.3：开评前须由业务管理员确认评审当前的评分模型（v7.4：持锁确认，不带请求体） */
async function confirmReviewRubric(client: CookieHttpClient, reviewId: string): Promise<void> {
  await openReviewRubric(client, reviewId);
  const confirmed = await client.json<any>(`/api/v1/reviews/${reviewId}/rubric/confirm`, {
    method: 'POST',
  });
  expect(confirmed.status).toBe(200);
}

/** v7.4：再评规则在评分模型里；评审要不同的规则时，在评审里改评分模型的再评规则 */
async function setReviewRetryPolicy(
  client: CookieHttpClient,
  reviewId: string,
  retryPolicy: { allowRetry: boolean; maxAttempts: number | null; attemptScoreCaps: number[] },
): Promise<void> {
  const view = await openReviewRubric(client, reviewId);
  if (JSON.stringify(view.rubric.schemaJson.defaultRetryPolicy) === JSON.stringify(retryPolicy)) {
    return;
  }
  const saved = await client.json<any>(`/api/v1/reviews/${reviewId}/rubric`, {
    method: 'PUT',
    jsonBody: { schemaJson: { ...view.rubric.schemaJson, defaultRetryPolicy: retryPolicy } },
  });
  expect(saved.status).toBe(200);
}

async function createReviewItem(
  client: CookieHttpClient,
  input: {
    title: string;
    kindCode: string;
    projectId: string;
    rubricId: string;
    retryPolicy: { allowRetry: boolean; maxAttempts: number | null; attemptScoreCaps: number[] };
    materials?: unknown[];
    dependsOnActivityId?: string;
    /** v6 P4.4：评审项的专家来自任务；给出时按这些专家分派（每个项目全部入选）。 */
    experts?: string[];
  },
): Promise<string> {
  const created = await client.json<{ items: Array<{ activity: { id: string } }> }>(
    '/api/v1/reviews',
    {
      jsonBody: {
        title: input.title,
        kindCode: input.kindCode,
        rubricId: input.rubricId,
        projectIds: [input.projectId],
      },
    },
  );
  expect(created.status).toBe(200);
  const activityId = created.body.data.items[0]!.activity.id;
  const reviewId = (created.body.data as any).review.id as string;
  await setReviewRetryPolicy(client, reviewId, input.retryPolicy);
  await confirmReviewRubric(client, reviewId);
  if (input.experts) {
    await dispatchReviewTasks(client, reviewId, input.experts);
  }
  if (input.materials !== undefined || input.dependsOnActivityId !== undefined) {
    const patched = await client.json(`/api/v1/activities/${activityId}`, {
      method: 'PATCH',
      jsonBody: {
        ...(input.materials !== undefined ? { materials: input.materials } : {}),
        ...(input.dependsOnActivityId !== undefined
          ? { dependsOnActivityId: input.dependsOnActivityId }
          : {}),
      },
    });
    expect(patched.status).toBe(200);
  }
  return activityId;
}

async function buildSampleHybridExcelBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('混合评审标准');
  ws.mergeCells('A1:E1');
  ws.getCell('A1').value = 'E2E 异构研发评审标准模板（Excel AI 编译输入）';
  ws.addRow(['评审维度', '评审细项', '类型说明', '分值或目标', '评估口径备注']);
  ws.addRow([
    '一、架构与工程',
    '核心模块分层与容灾设计',
    '数值打分',
    60,
    '评估架构解耦、无单点瓶颈（满分 60 分）',
  ]);
  ws.addRow([
    '一、架构与工程',
    '单元测试与契约说明',
    '数值打分',
    40,
    '评估接口契约完整性（满分 40 分）',
  ]);
  ws.addRow([
    '二、安全红线',
    '严禁硬编码密钥与越权访问（一票否决）',
    '一票否决 PASS_FAIL',
    '通过',
    '存在任何高危安全隐患直接否决',
  ]);
  ws.addRow([
    '二、安全红线',
    '核心接口 P99 响应耗时',
    '阈值比较 <= 200ms',
    '<= 200 ms',
    '压测 P99 须 <= 200 ms',
  ]);
  ws.addRow(['三、综合建议', '核心风险点与后续整改建议', '定性意见 TEXT', '-', '请专家记录风险项']);
  ws.getCell('B3').note = '请重点核查跨实例锁与数据库索引边界';
  const raw = await wb.xlsx.writeBuffer();
  return Buffer.from(raw);
}

describe('P3.3 only-review v5.3 Full-Chain E2E Regression & Security Suite', () => {
  let tmpDir: string;
  let prevStorage: string | undefined;
  let prevBackup: string | undefined;
  let repos: RepositoryContext;
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl: string;

  const USER_IDS = {
    admin: '11111111-1111-4111-8111-111111111101', // SYS_ADMIN, IND_GOV
    pmo: '11111111-1111-4111-8111-111111111102', // BIZ_ADMIN, IND_GOV
    zhang_arch: '11111111-1111-4111-8111-111111111103', // EXPERT, IND_FIN
    li_sec: '11111111-1111-4111-8111-111111111104', // EXPERT, IND_ENERGY
    wang_qa: '11111111-1111-4111-8111-111111111105', // EXPERT, IND_GOV
    zhao_mfg: '11111111-1111-4111-8111-111111111106', // EXPERT, IND_MFG
    chen_dev: '11111111-1111-4111-8111-111111111107', // USER, IND_MFG
  };

  const SEEDED = {
    proj1Id: '44444444-4444-4444-8444-444444444401',
    rubricInitId: '33333333-3333-4333-8333-333333333301',
    rubricDesignHybridId: '33333333-3333-4333-8333-333333333302',
    rubricGateReleaseId: '33333333-3333-4333-8333-333333333303',
  };

  let adminClient: CookieHttpClient;
  let pmoClient: CookieHttpClient;
  let zhangClient: CookieHttpClient;
  let liClient: CookieHttpClient;
  let wangClient: CookieHttpClient;
  let chenClient: CookieHttpClient;
  let zhaoClient: CookieHttpClient;

  // Shared entities across scenarios
  let compiledAndPublishedRubricId = '';
  let projAId = '';
  let projBId = '';
  let actA1Id = '';
  let actB1Id = '';
  let execB1Id = '';

  async function submitHybridScore(
    client: CookieHttpClient,
    execId: string,
    opts: {
      targetTotal?: number;
      defaultPass?: boolean;
      passFailOverrides?: Record<string, boolean>;
      overallComment?: string;
    } = {},
  ) {
    const me = await client.json<{ execution: { rubricSnapshot: HybridRubricSchemaDTO } }>(
      `/api/v1/executions/${execId}/submissions/me`,
    );
    expect(me.status).toBe(200);
    const built = buildExpertScoreForRubric(me.body.data.execution.rubricSnapshot, opts);
    return client.json(`/api/v1/executions/${execId}/submissions/me/submit`, {
      method: 'POST',
      jsonBody: {
        items: built.items,
        overallComment: opts.overallComment ?? 'E2E 异构评审综合结论完整。',
      },
    });
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-v5-e2e-'));
    prevStorage = process.env.STORAGE_ROOT;
    prevBackup = process.env.BACKUP_DIR;
    process.env.STORAGE_ROOT = path.join(tmpDir, 'artifacts');
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');

    const dbPath = path.join(tmpDir, 'e2e.sqlite');
    repos = await createRepositoryContext({ driver: 'sqlite', dbPath });
    const app = createApiApp(repos);
    server = Bun.serve({ port: 0, fetch: app.fetch });
    baseUrl = `http://127.0.0.1:${server.port}`;

    adminClient = new CookieHttpClient(baseUrl);
    pmoClient = new CookieHttpClient(baseUrl);
    zhangClient = new CookieHttpClient(baseUrl);
    liClient = new CookieHttpClient(baseUrl);
    wangClient = new CookieHttpClient(baseUrl);
    chenClient = new CookieHttpClient(baseUrl);
    zhaoClient = new CookieHttpClient(baseUrl);

    expect((await adminClient.login('admin', 'Foliover@2026')).status).toBe(200);
    expect((await pmoClient.login('pmo', 'Foliover@2026')).status).toBe(200);
    expect((await zhangClient.login('zhang_arch', 'Foliover@2026')).status).toBe(200);
    expect((await liClient.login('li_sec', 'Foliover@2026')).status).toBe(200);
    expect((await wangClient.login('wang_qa', 'Foliover@2026')).status).toBe(200);
    expect((await chenClient.login('chen_dev', 'Foliover@2026')).status).toBe(200);
    expect((await zhaoClient.login('zhao_mfg', 'Foliover@2026')).status).toBe(200);
  });

  afterAll(async () => {
    server.stop(true);
    await repos.maintenance.close();
    if (prevStorage === undefined) delete process.env.STORAGE_ROOT;
    else process.env.STORAGE_ROOT = prevStorage;
    if (prevBackup === undefined) delete process.env.BACKUP_DIR;
    else process.env.BACKUP_DIR = prevBackup;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Scenario 1: Auth security, CSRF, roles matrix, user edit/disable revocation & model management', async () => {
    expect(pmoClient.lastSetCookie.toLowerCase()).toContain('httponly');
    expect(pmoClient.lastSetCookie.toLowerCase()).toContain('samesite=lax');

    // Origin & Referer CSRF protection
    const badOrigin = await adminClient.json('/api/v1/admin/configs/upload.maxSizeMb', {
      method: 'PUT',
      headers: { Origin: 'https://evil.invalid' },
      jsonBody: { value: 60 },
    });
    expect(badOrigin.status).toBe(403);

    const badReferer = await adminClient.json('/api/v1/admin/configs/upload.maxSizeMb', {
      method: 'PUT',
      headers: { Referer: 'https://evil.invalid/page' },
      omitDefaultOrigin: true,
      jsonBody: { value: 60 },
    });
    expect(badReferer.status).toBe(403);

    // Roles matrix endpoint
    const rolesRes =
      await adminClient.json<Array<{ role: string; capabilities: string[] }>>(
        '/api/v1/admin/roles',
      );
    expect(rolesRes.status).toBe(200);
    expect(rolesRes.body.data.map((r) => r.role)).toEqual(['SYS_ADMIN', 'BIZ_ADMIN', 'USER']);

    // Model management (one prioritized list)
    const modelsBefore =
      await adminClient.json<Array<{ id: string; modelName: string }>>('/api/v1/admin/models');
    expect(modelsBefore.status).toBe(200);
    expect(modelsBefore.body.data.length).toBeGreaterThanOrEqual(1);

    const newModel = await adminClient.json<{ id: string; apiKeyMask: string }>(
      '/api/v1/admin/models',
      {
        jsonBody: {
          displayName: 'E2E Mock Chat Endpoint',
          baseUrl: 'mock://intranet-e2e',
          apiKey: 'sk-e2e-secret-9999',
          modelName: 'foliover-mock-v5',
        },
      },
    );
    expect(newModel.status).toBe(200);
    expect(newModel.body.data.apiKeyMask).not.toContain('secret');
    expect(newModel.body.data.apiKeyMask).toContain('****');

    const probe = await adminClient.json<{ status: string }>(
      `/api/v1/admin/models/${newModel.body.data.id}/test`,
      {
        jsonBody: {},
      },
    );
    expect(probe.status).toBe(200);
    expect(probe.body.data.status).toBe('OK');

    // SYS_ADMIN creates user -> forced password change -> admin edits & disables -> instant 401 revocation
    const secCreate = await adminClient.json<{ id: string }>('/api/v1/admin/users', {
      jsonBody: {
        username: 'e2e_v5_sec',
        displayName: 'E2E 权限测试员',
        deptCode: 'DEPT_QA',
        industryCode: 'IND_ENERGY',
        platformRole: 'USER',
        isExpert: false,
        initPassword: 'InitPass@2026',
      },
    });
    expect(secCreate.status).toBe(200);
    const secUserId = secCreate.body.data.id;

    const secClient = new CookieHttpClient(baseUrl);
    const login1 = await secClient.login('e2e_v5_sec', 'InitPass@2026');
    expect(login1.status).toBe(200);
    expect(login1.body.data.mustChangePwd).toBe(true);
    expect((await secClient.json('/api/v1/projects')).body.code).toBe('MUST_CHANGE_PASSWORD');

    expect(
      (
        await secClient.json('/api/v1/auth/change-password', {
          jsonBody: { oldPassword: 'InitPass@2026', newPassword: 'NewPass@2026' },
        })
      ).status,
    ).toBe(200);
    expect((await secClient.json('/api/v1/projects')).status).toBe(200);
    expect((await secClient.json('/api/v1/projects', { authMode: 'bearer' })).status).toBe(200);

    // Edit user role/expert & reset password -> immediate revocation
    const patchUser = await adminClient.json<{ isExpert: boolean }>(
      `/api/v1/admin/users/${secUserId}`,
      {
        method: 'PATCH',
        jsonBody: { isExpert: true, deptCode: 'DEPT_ARCH' },
      },
    );
    expect(patchUser.status).toBe(200);
    expect(patchUser.body.data.isExpert).toBe(true);

    expect(
      (
        await adminClient.json(`/api/v1/admin/users/${secUserId}/reset-password`, {
          jsonBody: { newPassword: 'ResetPass@2026' },
        })
      ).status,
    ).toBe(200);
    expect((await secClient.json('/api/v1/auth/me', { authMode: 'cookie' })).status).toBe(401);
    expect((await secClient.json('/api/v1/auth/me', { authMode: 'bearer' })).status).toBe(401);

    // Lockout after 5 failed attempts (423)
    const lockUser = await adminClient.json('/api/v1/admin/users', {
      jsonBody: {
        username: 'e2e_v5_lock',
        displayName: 'E2E 锁定账号',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_GOV',
        platformRole: 'USER',
        isExpert: false,
        initPassword: 'ValidPass@2026',
      },
    });
    expect(lockUser.status).toBe(200);
    const lockClient = new CookieHttpClient(baseUrl);
    for (let i = 0; i < 4; i++) {
      expect((await lockClient.login('e2e_v5_lock', 'Wrong@123')).status).toBe(401);
    }
    const fifth = await lockClient.login('e2e_v5_lock', 'Wrong@123');
    expect(fifth.status).toBe(423);
    expect(fifth.body.code).toBe('ACCOUNT_LOCKED');
    expect((await lockClient.login('e2e_v5_lock', 'ValidPass@2026')).status).toBe(423);
  });

  test('Scenario 2: Ordered stages, Excel import into a review -> Copilot SSE -> calibration, confirm & start completes the version', async () => {
    // Stage catalog read & reorder/save
    const stageGet = await pmoClient.json<{
      revision: number;
      stages: Array<{ stageCode: string; name: string; sortOrder: number; isActive: boolean }>;
    }>('/api/v1/stages?includeInactive=true');
    expect(stageGet.status).toBe(200);
    expect(stageGet.body.data.stages.length).toBeGreaterThanOrEqual(5);

    const stagePut = await pmoClient.json<{
      revision: number;
      stages: Array<{ stageCode: string }>;
    }>('/api/v1/stages', {
      method: 'PUT',
      jsonBody: {
        stages: [
          ...stageGet.body.data.stages.map((s) => ({
            stageCode: s.stageCode,
            name: s.name,
            sortOrder: s.sortOrder,
            isActive: s.isActive,
          })),
          { stageCode: 'RELEASE_GATE', name: '上线准出验证', sortOrder: 6, isActive: true },
        ],
      },
    });
    expect(stagePut.status).toBe(200);
    expect(stagePut.body.data.stages.some((s) => s.stageCode === 'RELEASE_GATE')).toBe(true);

    // 1. v7.3：Excel 导入到一个评审里（评分模型的修改都在评审中进行）
    const calProject = await pmoClient.json<{ id: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-V73-CAL',
        name: 'E2E 评分模型校准项目',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: USER_IDS.chen_dev,
        currentStageCode: 'INITIATION',
        visibilityScope: 'RESTRICTED',
        memberIds: [],
      },
    });
    expect(calProject.status).toBe(200);
    const calReview = await pmoClient.json<any>('/api/v1/reviews', {
      jsonBody: {
        title: 'E2E 评分模型校准评审',
        kindCode: 'INIT_REVIEW',
        projectIds: [calProject.body.data.id],
      },
    });
    expect(calReview.status).toBe(200);
    const calReviewId = calReview.body.data.review.id as string;
    const calActivityId = calReview.body.data.items[0].activity.id as string;
    await dispatchReviewTasks(pmoClient, calReviewId, [USER_IDS.wang_qa]);

    // v7.4：建评审时选了“稍后导入”；导入前先打开评分模型取得修改锁
    expect(calReview.body.data.review.rubricId).toBeNull();
    await openReviewRubric(pmoClient, calReviewId);
    const xlBuffer = await buildSampleHybridExcelBuffer();
    const form = new FormData();
    form.set('name', 'E2E Excel 编译混合评分模型');
    form.set(
      'file',
      new File([new Uint8Array(xlBuffer)], 'e2e_hybrid.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );

    const compileRes = await pmoClient.requestRaw(
      `/api/v1/reviews/${calReviewId}/rubric/import-excel`,
      { method: 'POST', body: form },
    );
    expect(compileRes.status).toBe(200);
    const compiledEnv = (await compileRes.json()) as ApiEnvelope<{
      rubric: {
        id: string;
        version: number;
        completedAt: string | null;
        schemaJson: HybridRubricSchemaDTO;
        sopMarkdown: string;
      };
      aiInferences: string[];
      warnings: string[];
      degraded: boolean;
    }>;
    expect(compiledEnv.data.rubric.version).toBe(1);
    expect(compiledEnv.data.rubric.completedAt).toBeNull();
    expect(compiledEnv.data.rubric.schemaJson.schemaVersion).toBe('3.0');
    expect(compiledEnv.data.aiInferences.length).toBeGreaterThanOrEqual(1);
    const compiledId = compiledEnv.data.rubric.id;

    // 2. Simulate verdict on compiled draft
    const simRes = await pmoClient.json<{ results: Array<{ caseName: string }> }>(
      `/api/v1/rubrics/${compiledId}/simulate`,
      { jsonBody: { schemaJson: compiledEnv.data.rubric.schemaJson } },
    );
    expect(simRes.status).toBe(200);
    expect(simRes.body.data.results.length).toBeGreaterThanOrEqual(2);

    // 3. Copilot SSE stream test
    const sseRes = await pmoClient.requestRaw(
      `/api/v1/reviews/${calReviewId}/rubric/copilot/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: '把合格线设为 85 分，第2次再评封顶 85 分',
          currentSchemaJson: compiledEnv.data.rubric.schemaJson,
          currentSopMarkdown: compiledEnv.data.rubric.sopMarkdown,
        }),
      },
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const sseText = await sseRes.text();
    expect(sseText).toContain('event: progress');
    expect(sseText).toContain('event: done');

    // 4. Calibrate a clean 3.0 rubric: score items + bonus item + pass item + comment item,
    //    then confirm and start the review: the first start completes the version.
    //    客观项在 P5.2 提供录入前无法出分，因此端到端流程使用纯主观评分模型。
    const calibratedSchema: HybridRubricSchemaDTO = {
      schemaVersion: '3.0',
      scoreStep: 0.5,
      requireOverallComment: true,
      verdictRule: { passScore: 80 },
      defaultRetryPolicy: {
        allowRetry: true,
        maxAttempts: 2,
        attemptScoreCaps: [100, 85],
      },
      dimensions: [
        {
          dimensionId: 'dim_arch_e2e',
          title: '一、系统设计与代码质量',
          maxScore: 100,
          items: [
            {
              itemId: 'e2e_score_arch',
              title: '系统分层与事务锁设计',
              categoryTag: 'ARCHITECTURE',
              sopAnchor: 'e2e_score_arch',
              scoring: { method: 'EXPERT_SCORE', maxScore: 60, requireCommentBelowRatio: 0.8 },
            },
            {
              itemId: 'e2e_score_del',
              title: '契约测试与灰度发布准备',
              categoryTag: 'DELIVERY',
              sopAnchor: 'e2e_score_del',
              scoring: { method: 'EXPERT_SCORE', maxScore: 40, requireCommentBelowRatio: 0.8 },
            },
            {
              itemId: 'e2e_bonus_innov',
              title: '技术创新加分',
              categoryTag: 'GENERAL',
              sopAnchor: 'e2e_bonus_innov',
              bonus: true,
              scoring: { method: 'EXPERT_SCORE', maxScore: 5, requireCommentBelowRatio: 0 },
            },
            {
              itemId: 'e2e_veto_sec',
              title: '安全漏洞与权限隔离红线',
              categoryTag: 'SECURITY',
              sopAnchor: 'e2e_veto_sec',
              scoring: {
                method: 'EXPERT_PASS',
                voteRule: 'UNANIMOUS',
                requireCommentWhenFailed: true,
              },
            },
            {
              itemId: 'e2e_text_risk',
              title: '专家关键风险提示',
              categoryTag: 'ARCHITECTURE',
              sopAnchor: 'e2e_text_risk',
              scoring: { method: 'EXPERT_COMMENT' },
            },
          ],
        },
      ],
    };

    const putRubric = await pmoClient.json<{ rubricId: string }>(
      `/api/v1/reviews/${calReviewId}/rubric`,
      {
        method: 'PUT',
        jsonBody: {
          name: 'E2E 校准混合评分模型',
          schemaJson: calibratedSchema,
          sopMarkdown: '<!-- item:e2e_score_arch -->\n### 架构口径\n- 清晰完整。\n',
        },
      },
    );
    expect(putRubric.status).toBe(200);
    // 导入的版本归本评审修改：原地保存
    expect(putRubric.body.data.rubricId).toBe(compiledId);

    // 没确认不能开评；确认后开评，版本完成，其他评审才能选用
    const unconfirmed = await pmoClient.json(`/api/v1/activities/${calActivityId}/executions`, {
      jsonBody: { startImmediately: true },
    });
    expect(unconfirmed.status).toBe(422);
    expect(unconfirmed.body.code).toBe('RUBRIC_NOT_CONFIRMED');
    await confirmReviewRubric(pmoClient, calReviewId);
    const calStart = await pmoClient.json(`/api/v1/activities/${calActivityId}/executions`, {
      jsonBody: { startImmediately: true },
    });
    expect(calStart.status).toBe(200);
    const completed = await pmoClient.json<{ completedAt: string | null }>(
      `/api/v1/rubrics/${compiledId}`,
    );
    expect(completed.body.data.completedAt).toBeTruthy();
    compiledAndPublishedRubricId = compiledId;

    // v7.4：下一次评审派生自这次评审 → 改再评规则 → 确认 → 开评
    const nextProject = await pmoClient.json<{ id: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-V74-DERIVE',
        name: 'E2E 派生评审项目',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_HEALTH',
        ownerId: USER_IDS.chen_dev,
        currentStageCode: 'INITIATION',
        visibilityScope: 'RESTRICTED',
        memberIds: [],
      },
    });
    expect(nextProject.status).toBe(200);
    const derived = await pmoClient.json<any>('/api/v1/reviews', {
      jsonBody: {
        title: 'E2E 派生的下一次评审',
        kindCode: 'INIT_REVIEW',
        derivedFromReviewId: calReviewId,
        projectIds: [nextProject.body.data.id],
      },
    });
    expect(derived.status).toBe(200);
    const derivedId = derived.body.data.review.id as string;
    const derivedActivityId = derived.body.data.items[0].activity.id as string;
    expect(derived.body.data.review.rubricId).toBe(compiledId);
    expect(derived.body.data.review.derivedFromReviewId).toBe(calReviewId);
    await dispatchReviewTasks(pmoClient, derivedId, [USER_IDS.wang_qa]);
    const newRetry = { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [100, 90, 80] };
    await setReviewRetryPolicy(pmoClient, derivedId, newRetry);
    const derivedRubric = await pmoClient.json<any>(`/api/v1/reviews/${derivedId}/rubric`);
    // 第一次修改复制为同一模型的新版本，原完成版本不变
    expect(derivedRubric.body.data.rubric.id).not.toBe(compiledId);
    expect(derivedRubric.body.data.rubric.schemaJson.defaultRetryPolicy).toEqual(newRetry);
    const derivedItem = await pmoClient.json<any>(`/api/v1/activities/${derivedActivityId}`);
    expect(derivedItem.body.data.reviewSpec.retryPolicy).toEqual(newRetry);
    await confirmReviewRubric(pmoClient, derivedId);
    const derivedStart = await pmoClient.json(
      `/api/v1/activities/${derivedActivityId}/executions`,
      { jsonBody: { startImmediately: true } },
    );
    expect(derivedStart.status).toBe(200);
    // 开评后不能再取修改锁
    const relock = await pmoClient.json<any>(`/api/v1/reviews/${derivedId}/rubric/lock`, {
      method: 'POST',
    });
    expect(relock.status).toBe(409);
    expect(relock.body.code).toBe('REVIEW_RUBRIC_LOCKED');
  });

  test('Scenario 3: Skeleton project visibility, SYS_ADMIN isolation, parallel PREPARING & soft dependency blocking', async () => {
    // Project A: RESTRICTED, IND_MFG, zhao_mfg is MEMBER (v6: project members cannot review it)
    const createA = await pmoClient.json<{ id: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-V5-A',
        name: 'E2E 制造项目 A',
        deptCode: 'DEPT_BIZ',
        industryCode: 'IND_MFG',
        ownerId: USER_IDS.chen_dev,
        currentStageCode: 'INITIATION',
        visibilityScope: 'RESTRICTED',
        memberIds: [USER_IDS.zhao_mfg],
      },
    });
    expect(createA.status).toBe(200);
    projAId = createA.body.data.id;

    // Project B: DEPT_ONLY, IND_GOV, no zhao_mfg / zhang_arch initially
    const createB = await pmoClient.json<{ id: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-V5-B',
        name: 'E2E 政务项目 B',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_GOV',
        ownerId: USER_IDS.chen_dev,
        currentStageCode: 'INITIATION',
        visibilityScope: 'DEPT_ONLY',
        memberIds: [],
      },
    });
    expect(createB.status).toBe(200);
    projBId = createB.body.data.id;

    // Visibility checks
    expect((await zhaoClient.json(`/api/v1/projects/${projAId}`)).status).toBe(200);
    expect((await zhaoClient.json(`/api/v1/projects/${projBId}`)).status).toBe(404);
    expect((await zhangClient.json(`/api/v1/projects/${projAId}`)).status).toBe(404);
    expect((await zhangClient.json(`/api/v1/projects/${projBId}`)).status).toBe(404);
    expect((await liClient.json(`/api/v1/projects/${projAId}`)).status).toBe(404);

    // Create Activity A1 (INITIATION) and Activity A2 (DESIGN, dependsOn A1) with offline/online MaterialRefs
    actA1Id = await createReviewItem(pmoClient, {
      title: '立项评审活动 A1',
      kindCode: 'INIT_REVIEW',
      projectId: projAId,
      rubricId: SEEDED.rubricInitId,
      retryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] },
      materials: [
        {
          id: 'm_offline',
          title: '线下纸质立项材料包',
          description: '会议室现场分发',
          versionTag: 'v1.0',
          isOnline: false,
        },
        {
          id: 'm_online',
          title: '内网基准参考文档',
          versionTag: 'v1.1',
          isOnline: true,
          onlineUrl: 'https://intranet.foliover.local/docs/e2e-spec',
        },
      ],
      experts: [USER_IDS.zhang_arch, USER_IDS.li_sec],
    });

    const actA2Id = await createReviewItem(pmoClient, {
      title: '设计评审活动 A2（依赖 A1）',
      kindCode: 'DESIGN_REVIEW',
      projectId: projAId,
      rubricId: compiledAndPublishedRubricId,
      retryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 85] },
      dependsOnActivityId: actA1Id,
      materials: [{ id: 'm_design', title: '系统设计初稿说明', isOnline: false }],
      experts: [USER_IDS.zhang_arch, USER_IDS.li_sec],
    });

    // Parallel preparation: create PREPARING execution on A2 while A1 is still PENDING!
    const prepA2 = await pmoClient.json<{ execution: { id: string; lifecycleStatus: string } }>(
      `/api/v1/activities/${actA2Id}/executions`,
      {
        jsonBody: {
          startImmediately: false,
        },
      },
    );
    expect(prepA2.status).toBe(200);
    expect(prepA2.body.data.execution.lifecycleStatus).toBe('PREPARING');
    const execA2Id = prepA2.body.data.execution.id;

    // Update PREPARING execution config (change experts/scoreCap)
    const patchPrep = await pmoClient.json(`/api/v1/executions/${execA2Id}`, {
      method: 'PATCH',
      jsonBody: {
        rubricId: compiledAndPublishedRubricId,
        scoreCap: 95,
      },
    });
    expect(patchPrep.status).toBe(200);

    // Attempting to start A2 while A1 is not PASSED -> 409 DEPENDENCY_NOT_SATISFIED
    const blockedStartA2 = await pmoClient.json(`/api/v1/executions/${execA2Id}/start`, {
      jsonBody: {},
    });
    expect(blockedStartA2.status).toBe(409);
    expect(blockedStartA2.body.code).toBe('DEPENDENCY_NOT_SATISFIED');

    // Create & complete Activity B1 on Project B to test SYS_ADMIN blind isolation & audit masking
    actB1Id = await createReviewItem(pmoClient, {
      title: 'B 项目立项评审',
      kindCode: 'INIT_REVIEW',
      projectId: projBId,
      rubricId: SEEDED.rubricInitId,
      retryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] },
      materials: [{ id: 'mb1', title: 'B 项目立项书', isOnline: false }],
      experts: [USER_IDS.zhang_arch, USER_IDS.li_sec],
    });

    const startB1 = await pmoClient.json<{ execution: { id: string } }>(
      `/api/v1/activities/${actB1Id}/executions`,
      {
        jsonBody: {
          startImmediately: true,
        },
      },
    );
    expect(startB1.status).toBe(200);
    execB1Id = startB1.body.data.execution.id;

    // Now zhang_arch can view Project B as assigned expert
    expect((await zhangClient.json(`/api/v1/projects/${projBId}`)).status).toBe(200);
    // chen_dev (project owner, non-expert) cannot score
    expect((await chenClient.json(`/api/v1/executions/${execB1Id}/submissions/me`)).status).toBe(
      403,
    );

    expect((await submitHybridScore(zhangClient, execB1Id, { targetTotal: 90 })).status).toBe(200);
    expect((await submitHybridScore(liClient, execB1Id, { targetTotal: 92 })).status).toBe(200);

    const compB1 = await pmoClient.json<{
      overallScore: { finalScore: number; subjectiveScore: number };
      activityStatus: string;
    }>(`/api/v1/executions/${execB1Id}/complete`, { jsonBody: { summaryComment: 'B1 立项通过' } });
    expect(compB1.status).toBe(200);
    expect(compB1.body.data.overallScore.subjectiveScore).toBe(91);
    expect(compB1.body.data.overallScore.finalScore).toBe(91);
    expect(compB1.body.data.activityStatus).toBe('PASSED');

    // SYS_ADMIN isolation on Project B activity/execution/result/export & audit masking
    const adminProjB = await adminClient.json<{
      activities: Array<{ currentExecutionSummary: { finalScore: number | null } | null }>;
    }>(`/api/v1/projects/${projBId}`);
    expect(adminProjB.status).toBe(200);
    expect(adminProjB.body.data.activities[0].currentExecutionSummary?.finalScore).toBeNull();

    expect((await adminClient.json(`/api/v1/executions/${execB1Id}`)).status).toBe(403);
    expect((await adminClient.json(`/api/v1/executions/${execB1Id}/result`)).status).toBe(403);
    expect((await adminClient.requestRaw(`/api/v1/executions/${execB1Id}/export`)).status).toBe(
      403,
    );

    const adminAudit = await adminClient.json<{
      items: Array<{ diffSnapshot: Record<string, unknown> }>;
    }>(`/api/v1/admin/audit-logs?action=EXECUTION_COMPLETED&targetId=${execB1Id}`);
    expect(adminAudit.status).toBe(200);
    expect(adminAudit.body.data.items.length).toBe(1);
    expect(adminAudit.body.data.items[0].diffSnapshot.finalScore).toBe('[MASKED_FOR_SYS_ADMIN]');
    expect(adminAudit.body.data.items[0].diffSnapshot.failedPassItemIds).toBe(
      '[MASKED_FOR_SYS_ADMIN]',
    );

    const pmoAudit = await pmoClient.json<{
      items: Array<{ diffSnapshot: Record<string, unknown> }>;
    }>(`/api/v1/admin/audit-logs?action=EXECUTION_COMPLETED&targetId=${execB1Id}`);
    expect(pmoAudit.body.data.items[0].diffSnapshot.finalScore).toBe(91);

    // Complete A1 quickly so Scenario 5 can test A2 unblocked start
    const startA1 = await pmoClient.json<{ execution: { id: string } }>(
      `/api/v1/activities/${actA1Id}/executions`,
      {
        jsonBody: {
          startImmediately: true,
        },
      },
    );
    expect(startA1.status).toBe(200);
    expect(
      (await submitHybridScore(zhangClient, startA1.body.data.execution.id, { targetTotal: 88 }))
        .status,
    ).toBe(200);
    expect(
      (await submitHybridScore(liClient, startA1.body.data.execution.id, { targetTotal: 90 }))
        .status,
    ).toBe(200);
    const compA1 = await pmoClient.json<{ activityStatus: string }>(
      `/api/v1/executions/${startA1.body.data.execution.id}/complete`,
      { jsonBody: {} },
    );
    expect(compA1.status).toBe(200);
    expect(compA1.body.data.activityStatus).toBe('PASSED');

    // Now A2's PREPARING execution starts cleanly!
    const startA2After = await pmoClient.json<{ lifecycleStatus: string }>(
      `/api/v1/executions/${execA2Id}/start`,
      {
        jsonBody: {},
      },
    );
    expect(startA2After.status).toBe(200);
    expect(startA2After.body.data.lifecycleStatus).toBe('SCORING');
  });

  test('Scenario 4: Industry avoidance, expert replacement, blind scoring isolation & resubmit', async () => {
    // Create a clean activity on Project A (IND_MFG) -> zhao_mfg (IND_MFG) must be excluded everywhere
    const actAvoidId = await createReviewItem(pmoClient, {
      title: '制造行业回避与盲评隔离测试评审',
      kindCode: 'DESIGN_REVIEW',
      projectId: projAId,
      rubricId: compiledAndPublishedRubricId,
      retryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 85] },
      materials: [{ id: 'm_avoid', title: '制造研发方案材料', isOnline: false }],
    });

    // 1. Candidates exclude zhao_mfg
    const candRes = await pmoClient.json<Array<{ userId: string }>>(
      `/api/v1/activities/${actAvoidId}/expert-candidates`,
    );
    expect(candRes.status).toBe(200);
    const candIds = candRes.body.data.map((c) => c.userId);
    expect(candIds).not.toContain(USER_IDS.zhao_mfg);
    expect(candIds).toContain(USER_IDS.zhang_arch);
    expect(candIds).toContain(USER_IDS.li_sec);
    expect(candIds).toContain(USER_IDS.wang_qa);

    // 2. The dispatch preview leaves zhao_mfg out and lists why
    const actAvoid = await pmoClient.json<any>(`/api/v1/activities/${actAvoidId}`);
    const avoidReviewId = actAvoid.body.data.activity.reviewId as string;
    const previewRes = await pmoClient.json<any>('/api/v1/tasks/dispatch/preview', {
      jsonBody: {
        sourceRef: { type: 'REVIEW', id: avoidReviewId },
        candidateUserIds: [USER_IDS.zhang_arch, USER_IDS.zhao_mfg, USER_IDS.wang_qa],
        params: { expertsPerProject: 2, maxProjectsPerExpert: null },
      },
    });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.tasks.map((t: any) => t.assigneeUserId)).not.toContain(
      USER_IDS.zhao_mfg,
    );
    const zhaoConflict = previewRes.body.data.conflicts.find(
      (c: any) => c.userId === USER_IDS.zhao_mfg,
    );
    // v6: zhao_mfg is both same-industry and a project member of A
    expect(zhaoConflict.reasons).toContain('SAME_INDUSTRY');
    expect(zhaoConflict.reasons).toContain('PROJECT_MEMBER');

    // 3. Confirming a hand-edited plan with zhao_mfg is rejected with 409 AVOIDANCE_CONFLICT
    const badPlan = await pmoClient.json('/api/v1/tasks/dispatch/confirm', {
      jsonBody: {
        plan: {
          sourceRef: { type: 'REVIEW', id: avoidReviewId },
          params: { expertsPerProject: 2, maxProjectsPerExpert: null },
          projectIds: [projAId],
          tasks: [
            { assigneeUserId: USER_IDS.zhang_arch, projectIds: [projAId] },
            { assigneeUserId: USER_IDS.zhao_mfg, projectIds: [projAId] },
          ],
        },
      },
    });
    expect(badPlan.status).toBe(409);
    expect(badPlan.body.code).toBe('AVOIDANCE_CONFLICT');
    expect(badPlan.body.message).toContain('同行业');
    expect(badPlan.body.message).toContain('项目成员');

    // A manual expert list on the execution is no longer accepted
    const manualExperts = await pmoClient.json(`/api/v1/activities/${actAvoidId}/executions`, {
      jsonBody: {
        startImmediately: true,
        expertUserIds: [USER_IDS.zhang_arch, USER_IDS.wang_qa],
      },
    });
    expect(manualExperts.status).toBe(400);

    // 4. Dispatch zhang_arch + wang_qa, start, then test replace validation
    await dispatchReviewTasks(pmoClient, avoidReviewId, [USER_IDS.zhang_arch, USER_IDS.wang_qa]);
    const goodStart = await pmoClient.json<{ execution: { id: string } }>(
      `/api/v1/activities/${actAvoidId}/executions`,
      { jsonBody: { startImmediately: true } },
    );
    expect(goodStart.status).toBe(200);
    const execId = goodStart.body.data.execution.id;

    // Replacing wang_qa with zhao_mfg fails 422
    const badReplace = await pmoClient.json(
      `/api/v1/executions/${execId}/experts/${USER_IDS.wang_qa}/replace`,
      { jsonBody: { newUserId: USER_IDS.zhao_mfg, reason: '同业回避拦截测试' } },
    );
    expect(badReplace.status).toBe(422);
    expect(badReplace.body.code).toBe('EXPERT_AVOIDANCE_CONFLICT');

    // Replacing wang_qa with li_sec succeeds & wang_qa immediately gets 403
    const goodReplace = await pmoClient.json(
      `/api/v1/executions/${execId}/experts/${USER_IDS.wang_qa}/replace`,
      { jsonBody: { newUserId: USER_IDS.li_sec, reason: '王海涛出差，改派李雪梅' } },
    );
    expect(goodReplace.status).toBe(200);
    expect((await wangClient.json(`/api/v1/executions/${execId}/submissions/me`)).status).toBe(403);

    // 5. Submit -> resubmit before finalize (overwrites) -> Blind isolation checks while SCORING
    expect((await submitHybridScore(zhangClient, execId, { targetTotal: 86 })).status).toBe(200);
    expect((await submitHybridScore(zhangClient, execId, { targetTotal: 90 })).status).toBe(200);
    const mine = await zhangClient.json<{ submission: { score: ExpertScoreDTO } | null }>(
      `/api/v1/executions/${execId}/submissions/me`,
    );
    expect(mine.status).toBe(200);
    const mineTotal = mine.body.data
      .submission!.score.items.filter((i) => i.itemId !== 'e2e_bonus_innov')
      .reduce((sum, i) => sum + (i.score ?? 0), 0);
    expect(mineTotal).toBe(90);

    for (const cl of [pmoClient, zhangClient]) {
      const rRes = await cl.json(`/api/v1/executions/${execId}/result`);
      expect(rRes.status).toBe(403);
      expect(rRes.body.code).toBe('SCORING_IN_PROGRESS');

      const exRes = await cl.requestRaw(`/api/v1/executions/${execId}/export`);
      expect(exRes.status).toBe(403);
    }

    const prog = await pmoClient.json<{ experts: Array<Record<string, unknown>> }>(
      `/api/v1/executions/${execId}/progress`,
    );
    expect(prog.status).toBe(200);
    for (const exp of prog.body.data.experts) {
      expect('computedTotalScore' in exp).toBe(false);
      expect('score' in exp).toBe(false);
      expect('items' in exp).toBe(false);
    }

    // Also test Abort & Revoke on SCORING node (does NOT consume retry quota; export returns 409; /result has abortedBeforeCompletion)
    const abortRes = await pmoClient.json<{
      mode: string;
      execution: { isRevoked: boolean; lifecycleStatus: string };
    }>(`/api/v1/executions/${execId}/revoke`, {
      jsonBody: { reason: '材料变更，中止并作废当前评分中节点' },
    });
    expect(abortRes.status).toBe(200);
    expect(abortRes.body.data.mode).toBe('ABORT_AND_REVOKE');
    expect(abortRes.body.data.execution.isRevoked).toBe(true);

    const abortedResult = await pmoClient.json<{
      abortedBeforeCompletion: boolean;
      revokeReason: string;
    }>(`/api/v1/executions/${execId}/result`);
    expect(abortedResult.status).toBe(200);
    expect(abortedResult.body.data.abortedBeforeCompletion).toBe(true);
    expect((await pmoClient.requestRaw(`/api/v1/executions/${execId}/export`)).status).toBe(409);

    // Since D1#1 was aborted, a brand new root D1#2 still starts at depth = 1, scoreCap = 100!
    const root2 = await pmoClient.json<{
      execution: { depth: number; sequenceNo: number; scoreCap: number | null };
    }>(`/api/v1/activities/${actAvoidId}/executions`, {
      jsonBody: {
        startImmediately: true,
      },
    });
    expect(root2.status).toBe(200);
    expect(root2.body.data.execution.depth).toBe(1);
    expect(root2.body.data.execution.sequenceNo).toBe(2);
    expect(root2.body.data.execution.scoreCap).toBe(100);
  });

  test('Scenario 5: Resubmit, failed pass item, concurrent complete race, Leaf-only Revoke & Retry exhaustion, Export & Worker', async () => {
    const actId = await createReviewItem(pmoClient, {
      title: '全链路异构裁决、竞态与分支链表验证活动',
      kindCode: 'PRE_ACCEPT_REVIEW',
      projectId: projAId,
      rubricId: compiledAndPublishedRubricId,
      retryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 85] },
      materials: [{ id: 'm_fin', title: '预验收评审包', isOnline: false }],
      experts: [USER_IDS.zhang_arch, USER_IDS.li_sec],
    });

    // Start D1#1 (SCORING)
    const d1Start = await pmoClient.json<{ execution: { id: string; depth: number } }>(
      `/api/v1/activities/${actId}/executions`,
      {
        jsonBody: {
          startImmediately: true,
        },
      },
    );
    expect(d1Start.status).toBe(200);
    const d1Id = d1Start.body.data.execution.id;

    // Completing before all submit -> 409 NOT_ALL_SUBMITTED
    const earlyComp = await pmoClient.json(`/api/v1/executions/${d1Id}/complete`, { jsonBody: {} });
    expect(earlyComp.status).toBe(409);
    expect(earlyComp.body.code).toBe('NOT_ALL_SUBMITTED');

    // zhang_arch submits 95, then resubmits with the security pass item failed; audit leaks NO scores
    expect((await submitHybridScore(zhangClient, d1Id, { targetTotal: 95 })).status).toBe(200);
    const prog1 = await pmoClient.json<{
      experts: Array<{ userId: string; submissionId: string | null; submitted: boolean }>;
    }>(`/api/v1/executions/${d1Id}/progress`);
    const zhangProg = prog1.body.data.experts.find((e) => e.userId === USER_IDS.zhang_arch)!;
    expect(zhangProg.submitted).toBe(true);
    const zhangSubId = zhangProg.submissionId!;

    // Both give numerical score 95 >= 80, BUT zhang_arch fails e2e_veto_sec (UNANIMOUS) -> FAILED_RETRYABLE
    expect(
      (
        await submitHybridScore(zhangClient, d1Id, {
          targetTotal: 95,
          passFailOverrides: { e2e_veto_sec: false },
        })
      ).status,
    ).toBe(200);

    const resubLogs = await pmoClient.json<{
      items: Array<{ diffSnapshot: Record<string, unknown> }>;
    }>(`/api/v1/admin/audit-logs?action=SUBMISSION_RESUBMITTED&targetId=${zhangSubId}`);
    expect(resubLogs.status).toBe(200);
    expect(resubLogs.body.data.items.length).toBe(1);
    expect('score' in resubLogs.body.data.items[0].diffSnapshot).toBe(false);
    expect('items' in resubLogs.body.data.items[0].diffSnapshot).toBe(false);

    expect(
      (
        await submitHybridScore(liClient, d1Id, {
          targetTotal: 95,
          passFailOverrides: { e2e_veto_sec: true },
        })
      ).status,
    ).toBe(200);

    const d1Done = await pmoClient.json<{
      execution: { outcome: string };
      overallScore: {
        finalScore: number;
        outcome: string;
        failedPassItemIds: string[];
        items: Array<{ itemId: string; votes?: { passed: number; total: number } }>;
      };
      activityStatus: string;
    }>(`/api/v1/executions/${d1Id}/complete`, { jsonBody: {} });
    expect(d1Done.status).toBe(200);
    expect(d1Done.body.data.overallScore.finalScore).toBe(95);
    expect(d1Done.body.data.overallScore.outcome).toBe('FAILED_RETRYABLE');
    expect(d1Done.body.data.overallScore.failedPassItemIds).toEqual(['e2e_veto_sec']);
    expect(
      d1Done.body.data.overallScore.items.find((i) => i.itemId === 'e2e_veto_sec')?.votes,
    ).toEqual({ passed: 1, total: 2 });
    expect(d1Done.body.data.execution.outcome).toBe('FAILED_RETRYABLE');
    expect(d1Done.body.data.activityStatus).toBe('FAILED_RETRYABLE');

    // Start D2#1 (child of d1Id, depth = 2, scoreCap = 85)
    const d2Start = await pmoClient.json<{
      execution: { id: string; depth: number; scoreCap: number; parentExecutionId: string };
    }>(`/api/v1/activities/${actId}/executions`, {
      jsonBody: {
        startImmediately: true,
      },
    });
    expect(d2Start.status).toBe(200);
    expect(d2Start.body.data.execution.depth).toBe(2);
    expect(d2Start.body.data.execution.scoreCap).toBe(85);
    expect(d2Start.body.data.execution.parentExecutionId).toBe(d1Id);
    const d2Id = d2Start.body.data.execution.id;

    // Non-leaf D1 revoke MUST be blocked because D2 is a live child!
    const nonLeafRevoke = await pmoClient.json(`/api/v1/executions/${d1Id}/revoke`, {
      jsonBody: { reason: '试图直接撤回非末端父节点' },
    });
    expect(nonLeafRevoke.status).toBe(409);

    // First make D2 fail (maxAttempts = 2 -> FAILED_FINAL!)
    expect((await submitHybridScore(zhangClient, d2Id, { targetTotal: 72 })).status).toBe(200);
    expect((await submitHybridScore(liClient, d2Id, { targetTotal: 74 })).status).toBe(200);
    const d2FailComp = await pmoClient.json<{
      execution: { outcome: string };
      activityStatus: string;
    }>(`/api/v1/executions/${d2Id}/complete`, { jsonBody: {} });
    expect(d2FailComp.status).toBe(200);
    expect(d2FailComp.body.data.execution.outcome).toBe('FAILED_FINAL');
    expect(d2FailComp.body.data.activityStatus).toBe('FAILED_FINAL');

    // Attempt 3rd execution blocked by MAX_ROUNDS_REACHED (409)
    const d3Blocked = await pmoClient.json(`/api/v1/activities/${actId}/executions`, {
      jsonBody: { startImmediately: true },
    });
    expect(d3Blocked.status).toBe(409);

    // Leaf-only Revoke on D2#1 -> restores Activity back to FAILED_RETRYABLE and points to D1!
    const leafRevoke = await pmoClient.json<{
      mode: string;
      projectedActivityState: { status: string; currentExecutionId: string | null };
    }>(`/api/v1/executions/${d2Id}/revoke`, {
      jsonBody: { reason: 'D2#1 材料版本错传，末端撤回重评' },
    });
    expect(leafRevoke.status).toBe(200);
    expect(leafRevoke.body.data.mode).toBe('REVOKE_COMPLETED');
    expect(leafRevoke.body.data.projectedActivityState.status).toBe('FAILED_RETRYABLE');
    expect(leafRevoke.body.data.projectedActivityState.currentExecutionId).toBe(d1Id);

    // Now start D2#2 (still depth = 2, sequenceNo = 2, scoreCap = 85)!
    const d2Second = await pmoClient.json<{
      execution: { id: string; depth: number; sequenceNo: number; scoreCap: number };
    }>(`/api/v1/activities/${actId}/executions`, {
      jsonBody: {
        startImmediately: true,
      },
    });
    expect(d2Second.status).toBe(200);
    expect(d2Second.body.data.execution.depth).toBe(2);
    expect(d2Second.body.data.execution.sequenceNo).toBe(3);
    expect(d2Second.body.data.execution.scoreCap).toBe(85);
    const d2_2Id = d2Second.body.data.execution.id;

    // Submit passing scores (total 94 >= 80, pass items pass) -> concurrent CompleteExecution race (3x -> 1x 200, 2x 409)
    expect((await submitHybridScore(zhangClient, d2_2Id, { targetTotal: 94 })).status).toBe(200);
    expect((await submitHybridScore(liClient, d2_2Id, { targetTotal: 94 })).status).toBe(200);

    const raceResults = await Promise.all([
      pmoClient.json(`/api/v1/executions/${d2_2Id}/complete`, {
        jsonBody: { summaryComment: '并发竞态 A' },
      }),
      pmoClient.json(`/api/v1/executions/${d2_2Id}/complete`, {
        jsonBody: { summaryComment: '并发竞态 B' },
      }),
      pmoClient.json(`/api/v1/executions/${d2_2Id}/complete`, {
        jsonBody: { summaryComment: '并发竞态 C' },
      }),
    ]);

    expect(raceResults.filter((r) => r.status === 200).length).toBe(1);
    expect(
      raceResults.filter((r) => r.status === 409 && r.body.code === 'INVALID_STATE_TRANSITION')
        .length,
    ).toBe(2);

    const winner = raceResults.find((r) => r.status === 200)!;
    expect(winner.body.data.overallScore.totalScore).toBe(94);
    expect(winner.body.data.overallScore.finalScore).toBe(85);
    expect(winner.body.data.overallScore.capped).toBe(true);
    expect(winner.body.data.overallScore.outcome).toBe('PASSED');
    expect(winner.body.data.activityStatus).toBe('PASSED');

    // Strictly 1 EXECUTION_COMPLETED audit log for d2_2Id
    const compLogs = await pmoClient.json<{ items: Array<{ targetId: string }> }>(
      `/api/v1/admin/audit-logs?action=EXECUTION_COMPLETED&targetId=${d2_2Id}`,
    );
    expect(compLogs.status).toBe(200);
    expect(compLogs.body.data.items.length).toBe(1);

    // Export .xlsx & parse via ExcelJS
    const xlsxRes = await pmoClient.requestRaw(`/api/v1/executions/${d2_2Id}/export`);
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    expect(xlsxBuf[0]).toBe(0x50);
    expect(xlsxBuf[1]).toBe(0x4b);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as any);
    expect(wb.worksheets.length).toBeGreaterThanOrEqual(1);
    expect(wb.worksheets[0].rowCount).toBeGreaterThanOrEqual(8);

    // Worker tick + manual backup + notifications verification
    await runWorkerTick(repos);
    const backupRes = await adminClient.json<{ backupFile: string }>(
      '/api/v1/admin/backups/trigger',
      {
        jsonBody: {},
      },
    );
    expect(backupRes.status).toBe(200);
    expect(backupRes.body.data.backupFile).toContain('foliover_');

    const zhangNotifs = await zhangClient.json<{ items: Array<{ refEntityId: string }> }>(
      '/api/v1/notifications?page=1&pageSize=30',
    );
    expect(zhangNotifs.status).toBe(200);
    expect(zhangNotifs.body.data.items.some((n) => n.refEntityId === d2_2Id)).toBe(true);
  });
});
