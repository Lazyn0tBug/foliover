import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { RepositoryContext } from '../../packages/domain/src/ports/repositories.ts';
import { createRepositoryContext } from '../../packages/infrastructure/src/repositories/factory.ts';
import type { ScoringRubricSchemaDTO, SubmissionScoresDTO } from '../../packages/rubric-core/src/types.ts';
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
      ...(init.headers ?? {}),
    };
    const method = init.method ?? 'GET';
    const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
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
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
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

  async login(username: string, password: string): Promise<{ status: number; body: ApiEnvelope<any>; res: Response }> {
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
 * Deterministically builds a valid SubmissionScoresDTO summing cleanly to targetTotal
 * in steps of `rubric.scoreStep` (0.5), respecting item maxScore caps and low-score comments.
 */
function buildSubmissionScoresForTotal(
  rubric: ScoringRubricSchemaDTO,
  targetTotal: number,
): SubmissionScoresDTO {
  const step = rubric.scoreStep || 0.5;
  const targetUnits = Math.round(targetTotal / step);
  const flatItems: Array<{ dimensionId: string; itemId: string; maxScore: number; thresholdRatio: number; units: number; maxUnits: number }> = [];

  for (const dim of rubric.dimensions) {
    for (const it of dim.items) {
      flatItems.push({
        dimensionId: dim.dimensionId,
        itemId: it.itemId,
        maxScore: it.maxScore,
        thresholdRatio: it.requireCommentBelowRatio ?? 0.8,
        units: 0,
        maxUnits: Math.round(it.maxScore / step),
      });
    }
  }

  // Proportional baseline then distribute remainder units
  let assigned = 0;
  for (const item of flatItems) {
    const share = Math.min(item.maxUnits, Math.floor((targetUnits * item.maxUnits) / Math.round(100 / step)));
    item.units = share;
    assigned += share;
  }
  let idx = 0;
  while (assigned < targetUnits && idx < flatItems.length * 200) {
    const item = flatItems[idx % flatItems.length];
    if (item.units < item.maxUnits) {
      item.units += 1;
      assigned += 1;
    }
    idx++;
  }
  while (assigned > targetUnits && idx < flatItems.length * 200) {
    const item = flatItems[idx % flatItems.length];
    if (item.units > 0) {
      item.units -= 1;
      assigned -= 1;
    }
    idx++;
  }

  return {
    dimensions: rubric.dimensions.map((dim) => ({
      dimensionId: dim.dimensionId,
      items: dim.items.map((it) => {
        const entry = flatItems.find((f) => f.dimensionId === dim.dimensionId && f.itemId === it.itemId)!;
        const score = Number((entry.units * step).toFixed(2));
        const needsComment = score < it.maxScore * (it.requireCommentBelowRatio ?? 0.8);
        return {
          itemId: it.itemId,
          score,
          comment: needsComment ? `E2E 专项整改意见：${it.title}需补充量化证据` : '',
        };
      }),
    })),
  };
}

describe('W3.1 Full-Chain E2E Regression & Security Isolation Suite', () => {
  let tmpDir: string;
  let prevStorage: string | undefined;
  let prevBackup: string | undefined;
  let repos: RepositoryContext;
  let server: ReturnType<typeof Bun.serve>;
  let baseUrl: string;

  // Seeded user IDs from packages/db/src/seed.ts
  const USER_IDS = {
    admin: '11111111-1111-4111-8111-111111111101', // SYS_ADMIN, IND_GOV
    pmo: '11111111-1111-4111-8111-111111111102', // BIZ_ADMIN, IND_GOV
    zhang_arch: '11111111-1111-4111-8111-111111111103', // USER/EXPERT, IND_FIN, DEPT_ARCH
    li_sec: '11111111-1111-4111-8111-111111111104', // USER/EXPERT, IND_ENERGY, DEPT_QA
    wang_qa: '11111111-1111-4111-8111-111111111105', // USER/EXPERT, IND_GOV, DEPT_QA
    zhao_mfg: '11111111-1111-4111-8111-111111111106', // USER/EXPERT, IND_MFG, DEPT_BIZ
    chen_dev: '11111111-1111-4111-8111-111111111107', // USER, IND_MFG, DEPT_RD
  };

  let adminClient: CookieHttpClient;
  let pmoClient: CookieHttpClient;
  let zhangClient: CookieHttpClient;
  let liClient: CookieHttpClient;
  let wangClient: CookieHttpClient;
  let chenClient: CookieHttpClient;

  // Shared projects created across scenarios
  let projectAId = '';
  let projectBId = '';
  let projectAFlowRound1Id = '';

  async function uploadDummyPdf(client: CookieHttpClient, projectId: string, filename = 'e2e_material.pdf'): Promise<string> {
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii');
    const form = new FormData();
    form.set('projectId', projectId);
    form.set('file', new File([pdfBytes], filename, { type: 'application/pdf' }));
    const res = await client.requestRaw('/api/v1/artifacts/upload', {
      method: 'POST',
      body: form,
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as ApiEnvelope<{ artifactId: string }>;
    return json.data.artifactId;
  }

  async function submitExpertScore(
    client: CookieHttpClient,
    roundId: string,
    targetTotal: number,
    overallComment = 'E2E 综合评审意见完整。',
  ) {
    const subGet = await client.json<{ submission: any; rubric: { schemaJson: ScoringRubricSchemaDTO } }>(
      `/api/v1/rounds/${roundId}/submissions/me`,
    );
    expect(subGet.status).toBe(200);
    const scores = buildSubmissionScoresForTotal(subGet.body.data.rubric.schemaJson, targetTotal);
    const subPost = await client.json(`/api/v1/rounds/${roundId}/submissions/me/submit`, {
      method: 'POST',
      jsonBody: { scores, overallComment },
    });
    return subPost;
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-w3-e2e-'));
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

    expect((await adminClient.login('admin', 'Foliover@2026')).status).toBe(200);
    expect((await pmoClient.login('pmo', 'Foliover@2026')).status).toBe(200);
    expect((await zhangClient.login('zhang_arch', 'Foliover@2026')).status).toBe(200);
    expect((await liClient.login('li_sec', 'Foliover@2026')).status).toBe(200);
    expect((await wangClient.login('wang_qa', 'Foliover@2026')).status).toBe(200);
    expect((await chenClient.login('chen_dev', 'Foliover@2026')).status).toBe(200);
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

  test('Scenario 1: Multi-role boundary (Project A member vs Project B expert), visibility scope, and SYS_ADMIN score masking', async () => {
    // Create Project A (RESTRICTED, zhang_arch is MEMBER) and Project B (DEPT_ONLY, DEPT_RD, zhang_arch not member yet)
    const createA = await pmoClient.json<{ projectId: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-E2E-A',
        name: 'E2E 制造核心项目 A',
        deptCode: 'DEPT_BIZ',
        industryCode: 'IND_MFG',
        ownerId: USER_IDS.chen_dev,
        visibilityScope: 'RESTRICTED',
        memberIds: [USER_IDS.zhang_arch],
      },
    });
    expect(createA.status).toBe(200);
    projectAId = createA.body.data.projectId;

    const createB = await pmoClient.json<{ projectId: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-E2E-B',
        name: 'E2E 政务协同项目 B',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_GOV',
        ownerId: USER_IDS.chen_dev,
        visibilityScope: 'DEPT_ONLY',
        memberIds: [],
      },
    });
    expect(createB.status).toBe(200);
    projectBId = createB.body.data.projectId;

    // zhang_arch (DEPT_ARCH) can access Project A (as MEMBER), cannot access Project B yet (DEPT_ONLY + not member)
    const zhangGetA = await zhangClient.json(`/api/v1/projects/${projectAId}`);
    expect(zhangGetA.status).toBe(200);
    expect(zhangGetA.body.data.project.myProjectRole).toBe('MEMBER');

    const zhangGetB_before = await zhangClient.json(`/api/v1/projects/${projectBId}`);
    expect(zhangGetB_before.status).toBe(404);

    // li_sec (DEPT_QA) cannot see either RESTRICTED Project A or DEPT_ONLY Project B
    expect((await liClient.json(`/api/v1/projects/${projectAId}`)).status).toBe(404);
    expect((await liClient.json(`/api/v1/projects/${projectBId}`)).status).toBe(404);

    // Assign zhang_arch & li_sec as experts on Project B Node 1
    const projBDetail = await pmoClient.json(`/api/v1/projects/${projectBId}`);
    const bNode1 = projBDetail.body.data.nodes[0];
    const bTask1 = bNode1.reviews[0];
    const bArtId = await uploadDummyPdf(pmoClient, projectBId, 'project_b_spec.pdf');

    expect((await pmoClient.json(`/api/v1/nodes/${bNode1.nodeId}/submit`, { jsonBody: {} })).status).toBe(200);

    const startB = await pmoClient.json<{ roundId: string }>(`/api/v1/tasks/${bTask1.taskId}/rounds`, {
      jsonBody: {
        expertUserIds: [USER_IDS.zhang_arch, USER_IDS.li_sec],
        artifactIds: [bArtId],
        assignMode: 'MANUAL',
      },
    });
    expect(startB.status).toBe(200);
    const bRoundId = startB.body.data.roundId;

    // Now zhang_arch can view Project B as assigned expert, has myProjectRole=null, and cannot perform BIZ_ADMIN actions
    const zhangGetB_after = await zhangClient.json(`/api/v1/projects/${projectBId}`);
    expect(zhangGetB_after.status).toBe(200);
    expect(zhangGetB_after.body.data.project.myProjectRole).toBeNull();
    expect((await zhangClient.json(`/api/v1/nodes/${bNode1.nodeId}/confirm`, { jsonBody: {} })).status).toBe(403);

    // chen_dev (owner of Project B, not assigned expert) cannot score Project B round
    expect((await chenClient.json(`/api/v1/rounds/${bRoundId}/submissions/me`)).status).toBe(403);

    // zhang_arch & li_sec score Project B and pmo completes
    expect((await submitExpertScore(zhangClient, bRoundId, 90)).status).toBe(200);
    expect((await submitExpertScore(liClient, bRoundId, 92)).status).toBe(200);
    const completeB = await pmoClient.json(`/api/v1/rounds/${bRoundId}/complete`, {
      jsonBody: { summaryComment: 'B 项目立项通过' },
    });
    expect(completeB.status).toBe(200);
    expect(completeB.body.data.finalScore).toBe(91);

    // SYS_ADMIN isolation: can open project metadata (scores nulled), blocked from result/export, audit scores masked
    const adminProjB = await adminClient.json(`/api/v1/projects/${projectBId}`);
    expect(adminProjB.status).toBe(200);
    expect(adminProjB.body.data.nodes[0].reviews[0].latestFinalScore).toBeNull();
    expect(adminProjB.body.data.nodes[0].reviews[0].latestIsPassed).toBeNull();

    expect((await adminClient.json(`/api/v1/rounds/${bRoundId}`)).status).toBe(403);
    expect((await adminClient.json(`/api/v1/rounds/${bRoundId}/result`)).status).toBe(403);
    expect((await adminClient.requestRaw(`/api/v1/rounds/${bRoundId}/export`)).status).toBe(403);

    const adminLogs = await adminClient.json<{ items: Array<{ targetId: string; diffSnapshot: Record<string, unknown> }> }>(
      `/api/v1/admin/audit-logs?action=ROUND_COMPLETED&targetId=${bRoundId}`,
    );
    expect(adminLogs.status).toBe(200);
    expect(adminLogs.body.data.items.length).toBe(1);
    expect(adminLogs.body.data.items[0].diffSnapshot.finalScore).toBe('[MASKED_FOR_SYS_ADMIN]');

    // BIZ_ADMIN sees unmasked audit score
    const pmoLogs = await pmoClient.json<{ items: Array<{ diffSnapshot: Record<string, unknown> }> }>(
      `/api/v1/admin/audit-logs?action=ROUND_COMPLETED&targetId=${bRoundId}`,
    );
    expect(pmoLogs.status).toBe(200);
    expect(pmoLogs.body.data.items[0].diffSnapshot.finalScore).toBe(91);
  });

  test('Scenario 2: Industry avoidance enforced across candidates, suggestions, manual start, and expert replacement', async () => {
    const projADetail = await pmoClient.json(`/api/v1/projects/${projectAId}`);
    const aNode1 = projADetail.body.data.nodes[0];
    const aTask1 = aNode1.reviews[0];
    const aArtId = await uploadDummyPdf(pmoClient, projectAId, 'project_a_init.pdf');

    expect((await pmoClient.json(`/api/v1/nodes/${aNode1.nodeId}/submit`, { jsonBody: {} })).status).toBe(200);

    // Project A is IND_MFG -> zhao_mfg (IND_MFG) must be excluded from candidates
    const candRes = await pmoClient.json<{ candidates: Array<{ userId: string; industryCode: string }> }>(
      `/api/v1/tasks/${aTask1.taskId}/expert-candidates`,
    );
    expect(candRes.status).toBe(200);
    const candIds = candRes.body.data.candidates.map((c) => c.userId);
    expect(candIds).not.toContain(USER_IDS.zhao_mfg);
    expect(candIds).toContain(USER_IDS.zhang_arch);
    expect(candIds).toContain(USER_IDS.li_sec);
    expect(candIds).toContain(USER_IDS.wang_qa);

    // Suggest 3 experts excludes zhao_mfg; asking 4 experts fails with 422 EXPERT_AVOIDANCE_CONFLICT
    const suggest3 = await pmoClient.json<{ experts: Array<{ userId: string }> }>(
      `/api/v1/tasks/${aTask1.taskId}/expert-suggestions`,
      { jsonBody: { count: 3 } },
    );
    expect(suggest3.status).toBe(200);
    expect(suggest3.body.data.experts.length).toBe(3);
    expect(suggest3.body.data.experts.map((e) => e.userId)).not.toContain(USER_IDS.zhao_mfg);

    const suggest4 = await pmoClient.json(`/api/v1/tasks/${aTask1.taskId}/expert-suggestions`, {
      jsonBody: { count: 4 },
    });
    expect(suggest4.status).toBe(422);
    expect(suggest4.body.code).toBe('EXPERT_AVOIDANCE_CONFLICT');

    // Manual assignment containing same-industry zhao_mfg rejected with 422
    const badStart = await pmoClient.json(`/api/v1/tasks/${aTask1.taskId}/rounds`, {
      jsonBody: {
        expertUserIds: [USER_IDS.zhang_arch, USER_IDS.zhao_mfg],
        artifactIds: [aArtId],
        assignMode: 'MANUAL',
      },
    });
    expect(badStart.status).toBe(422);
    expect(badStart.body.code).toBe('EXPERT_AVOIDANCE_CONFLICT');

    // Start valid round with zhang_arch + wang_qa
    const goodStart = await pmoClient.json<{ roundId: string }>(`/api/v1/tasks/${aTask1.taskId}/rounds`, {
      jsonBody: {
        expertUserIds: [USER_IDS.zhang_arch, USER_IDS.wang_qa],
        artifactIds: [aArtId],
        assignMode: 'MANUAL',
      },
    });
    expect(goodStart.status).toBe(200);
    projectAFlowRound1Id = goodStart.body.data.roundId;

    // Replacing wang_qa with same-industry zhao_mfg rejected with 422
    const badReplace = await pmoClient.json(
      `/api/v1/rounds/${projectAFlowRound1Id}/experts/${USER_IDS.wang_qa}/replace`,
      { jsonBody: { newUserId: USER_IDS.zhao_mfg, reason: '测试同业拦截' } },
    );
    expect(badReplace.status).toBe(422);
    expect(badReplace.body.code).toBe('EXPERT_AVOIDANCE_CONFLICT');

    // Replacing wang_qa with cross-industry li_sec succeeds; wang_qa immediately loses scoring access
    const goodReplace = await pmoClient.json(
      `/api/v1/rounds/${projectAFlowRound1Id}/experts/${USER_IDS.wang_qa}/replace`,
      { jsonBody: { newUserId: USER_IDS.li_sec, reason: '王海涛出差，由李雪梅补位' } },
    );
    expect(goodReplace.status).toBe(200);
    expect((await wangClient.json(`/api/v1/rounds/${projectAFlowRound1Id}/submissions/me`)).status).toBe(403);
  });

  test('Scenario 3: Scoring-phase isolation blocks /result & /export (403) and omits scores from progress & audit', async () => {
    // Load rubric & save draft first, then submit for zhang_arch
    const me = await zhangClient.json<{ submission: any; rubric: { schemaJson: ScoringRubricSchemaDTO } }>(
      `/api/v1/rounds/${projectAFlowRound1Id}/submissions/me`,
    );
    expect(me.status).toBe(200);
    const draftScores = buildSubmissionScoresForTotal(me.body.data.rubric.schemaJson, 88);
    expect(
      (
        await zhangClient.json(`/api/v1/rounds/${projectAFlowRound1Id}/submissions/me/draft`, {
          method: 'PUT',
          jsonBody: { scores: draftScores, overallComment: '暂存草稿意见' },
        })
      ).status,
    ).toBe(200);

    const subZhang = await submitExpertScore(zhangClient, projectAFlowRound1Id, 90, '第一次提交意见');
    expect(subZhang.status).toBe(200);

    // Block /result and /export while SCORING
    for (const cl of [pmoClient, zhangClient]) {
      const resView = await cl.json(`/api/v1/rounds/${projectAFlowRound1Id}/result`);
      expect(resView.status).toBe(403);
      expect(resView.body.code).toBe('SCORING_IN_PROGRESS');

      const resExport = await cl.requestRaw(`/api/v1/rounds/${projectAFlowRound1Id}/export`);
      expect(resExport.status).toBe(403);
    }

    // Round detail hides scores
    const roundMeta = await pmoClient.json(`/api/v1/rounds/${projectAFlowRound1Id}`);
    expect(roundMeta.status).toBe(200);
    expect(roundMeta.body.data.finalScore).toBeNull();
    expect(roundMeta.body.data.isPassed).toBeNull();

    // Progress endpoint shows statuses only, never scores
    const prog = await pmoClient.json<{ experts: Array<Record<string, unknown>> }>(
      `/api/v1/rounds/${projectAFlowRound1Id}/progress`,
    );
    expect(prog.status).toBe(200);
    for (const exp of prog.body.data.experts) {
      expect('totalScore' in exp).toBe(false);
      expect('scores' in exp).toBe(false);
    }
  });

  test('Scenario 4: Return submission -> resubmit -> concurrent CompleteRound race (1x 200, 2x 409) -> Excel export & Worker notification', async () => {
    const progressBefore = await pmoClient.json<{ experts: Array<{ userId: string; submissionId: string | null }> }>(
      `/api/v1/rounds/${projectAFlowRound1Id}/progress`,
    );
    const zhangSubId = progressBefore.body.data.experts.find((e) => e.userId === USER_IDS.zhang_arch)!.submissionId!;

    // Completing before all experts submit fails with 409 NOT_ALL_SUBMITTED
    const earlyComplete = await pmoClient.json(`/api/v1/rounds/${projectAFlowRound1Id}/complete`, {
      jsonBody: {},
    });
    expect(earlyComplete.status).toBe(409);
    expect(earlyComplete.body.code).toBe('NOT_ALL_SUBMITTED');

    // PMO returns zhang_arch's submission
    const retRes = await pmoClient.json(
      `/api/v1/rounds/${projectAFlowRound1Id}/submissions/${zhangSubId}/return`,
      { jsonBody: { reason: '请细化系统并发安全性评价' } },
    );
    expect(retRes.status).toBe(200);

    // SUBMISSION_RETURNED audit snapshot must NOT leak any scores
    const returnLogs = await pmoClient.json<{ items: Array<{ diffSnapshot: Record<string, unknown> }> }>(
      `/api/v1/admin/audit-logs?action=SUBMISSION_RETURNED&targetId=${zhangSubId}`,
    );
    expect(returnLogs.status).toBe(200);
    expect(returnLogs.body.data.items.length).toBe(1);
    const retSnap = returnLogs.body.data.items[0].diffSnapshot;
    expect('totalScore' in retSnap).toBe(false);
    expect('scores' in retSnap).toBe(false);

    // li_sec submits 94, zhang_arch re-submits 92 -> avg 93
    expect((await submitExpertScore(liClient, projectAFlowRound1Id, 94, '安全设计完备')).status).toBe(200);
    expect((await submitExpertScore(zhangClient, projectAFlowRound1Id, 92, '已补充安全并发评估')).status).toBe(200);

    // Concurrent CompleteRound race: 3 simultaneous requests -> strictly 1 wins (200), 2 rejected cleanly (409)
    const raceResults = await Promise.all([
      pmoClient.json(`/api/v1/rounds/${projectAFlowRound1Id}/complete`, { jsonBody: { summaryComment: '并发竞态 A' } }),
      pmoClient.json(`/api/v1/rounds/${projectAFlowRound1Id}/complete`, { jsonBody: { summaryComment: '并发竞态 B' } }),
      pmoClient.json(`/api/v1/rounds/${projectAFlowRound1Id}/complete`, { jsonBody: { summaryComment: '并发竞态 C' } }),
    ]);

    const okCount = raceResults.filter((r) => r.status === 200).length;
    const conflictCount = raceResults.filter((r) => r.status === 409 && r.body.code === 'INVALID_STATE_TRANSITION').length;
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(2);

    const winner = raceResults.find((r) => r.status === 200)!;
    expect(winner.body.data.avgScore).toBe(93);
    expect(winner.body.data.finalScore).toBe(93);
    expect(winner.body.data.passed).toBe(true);

    // Strictly 1 ROUND_COMPLETED audit record written
    const completeAudit = await pmoClient.json<{ items: Array<{ targetId: string }> }>(
      `/api/v1/admin/audit-logs?action=ROUND_COMPLETED&targetId=${projectAFlowRound1Id}`,
    );
    expect(completeAudit.status).toBe(200);
    expect(completeAudit.body.data.items.length).toBe(1);

    // Result & XLSX export verification
    const resultJson = await pmoClient.json(`/api/v1/rounds/${projectAFlowRound1Id}/result`);
    expect(resultJson.status).toBe(200);
    expect(resultJson.body.data.experts.length).toBe(2);

    const xlsxRes = await pmoClient.requestRaw(`/api/v1/rounds/${projectAFlowRound1Id}/export`);
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers.get('content-type')).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    expect(xlsxBuf[0]).toBe(0x50); // 'P'
    expect(xlsxBuf[1]).toBe(0x4b); // 'K'
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as any);
    expect(wb.worksheets.length).toBeGreaterThanOrEqual(1);

    // Process outbox via worker tick & verify owner notification arrived
    await runWorkerTick(repos);
    const chenNotifs = await chenClient.json<{ items: Array<{ category: string; refEntityId: string }> }>(
      '/api/v1/notifications?page=1&pageSize=20',
    );
    expect(chenNotifs.status).toBe(200);
    expect(chenNotifs.body.data.items.some((n) => n.refEntityId === projectAFlowRound1Id)).toBe(true);
  });

  test('Scenario 5 & 6: Multi-round capping (85), 0-task ConfirmNode, 3x fail TERMINATED/SUSPENDED, MAX_ROUNDS_REACHED, and VoidRound rollback', async () => {
    // Snapshot seeded PRJ-2026-001 node count before editing global stage definitions
    const seededProjBefore = await pmoClient.json('/api/v1/projects/44444444-4444-4444-8444-444444444401');
    expect(seededProjBefore.status).toBe(200);
    const seededNodesBefore = seededProjBefore.body.data.nodes.length;

    // Configure global stages: INITIATION (1 review) -> GATE_EMPTY (0 reviews) -> DESIGN (1 review), others inactive
    const curStages = await pmoClient.json<{ revision: number }>('/api/v1/stage-definitions?includeInactive=true');
    expect(curStages.status).toBe(200);
    const updateStages = await pmoClient.json('/api/v1/stage-definitions', {
      method: 'PUT',
      jsonBody: {
        revision: curStages.body.data.revision,
        stages: [
          { stageCode: 'INITIATION', name: '立项评审', sortOrder: 1, isActive: true, reviewPackageCodes: ['INIT_REVIEW'] },
          { stageCode: 'GATE_EMPTY', name: '内部准备确认', sortOrder: 2, isActive: true, reviewPackageCodes: [] },
          { stageCode: 'DESIGN', name: '设计评审', sortOrder: 3, isActive: true, reviewPackageCodes: ['DESIGN_REVIEW'] },
          { stageCode: 'DEVELOPMENT', name: '研发', sortOrder: 4, isActive: false, reviewPackageCodes: [] },
          { stageCode: 'ACCEPTANCE_TEST', name: '验收测试', sortOrder: 5, isActive: false, reviewPackageCodes: [] },
          { stageCode: 'PRE_ACCEPTANCE', name: '初验', sortOrder: 6, isActive: false, reviewPackageCodes: [] },
          { stageCode: 'FINAL_ACCEPTANCE', name: '终验', sortOrder: 7, isActive: false, reviewPackageCodes: [] },
        ],
      },
    });
    expect(updateStages.status).toBe(200);

    // Existing seeded project remains isolated with original 6 nodes
    const seededProjAfter = await pmoClient.json('/api/v1/projects/44444444-4444-4444-8444-444444444401');
    expect(seededProjAfter.body.data.nodes.length).toBe(seededNodesBefore);

    // Create flow project
    const flowProjRes = await pmoClient.json<{ projectId: string }>('/api/v1/projects', {
      jsonBody: {
        projectCode: 'PRJ-E2E-FLOW',
        name: 'E2E 全流程状态机验证项目',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_MFG',
        ownerId: USER_IDS.chen_dev,
        visibilityScope: 'PUBLIC_INTERNAL',
        memberIds: [],
      },
    });
    expect(flowProjRes.status).toBe(200);
    const flowProjId = flowProjRes.body.data.projectId;
    const flowArtId = await uploadDummyPdf(pmoClient, flowProjId, 'flow_spec.pdf');

    const proj0 = await pmoClient.json(`/api/v1/projects/${flowProjId}`);
    const node1 = proj0.body.data.nodes[0];
    const node2 = proj0.body.data.nodes[1];
    const node3 = proj0.body.data.nodes[2];
    const task1 = node1.reviews[0];
    const task3 = node3.reviews[0];

    // Guard checks: jumping to non-current node2 or non-BIZ_ADMIN submit fails
    expect((await pmoClient.json(`/api/v1/nodes/${node2.nodeId}/confirm`, { jsonBody: {} })).status).toBe(409);
    expect((await chenClient.json(`/api/v1/nodes/${node1.nodeId}/submit`, { jsonBody: {} })).status).toBe(403);

    // Submit Node 1
    expect((await pmoClient.json(`/api/v1/nodes/${node1.nodeId}/submit`, { jsonBody: {} })).status).toBe(200);

    // Round 1 FAIL (<85): 80 -> FAILED
    const r1Start = await pmoClient.json<{ roundId: string }>(`/api/v1/tasks/${task1.taskId}/rounds`, {
      jsonBody: { expertUserIds: [USER_IDS.zhang_arch, USER_IDS.li_sec], artifactIds: [flowArtId], assignMode: 'MANUAL' },
    });
    expect(r1Start.status).toBe(200);
    expect((await submitExpertScore(zhangClient, r1Start.body.data.roundId, 80)).status).toBe(200);
    expect((await submitExpertScore(liClient, r1Start.body.data.roundId, 80)).status).toBe(200);
    const r1Done = await pmoClient.json(`/api/v1/rounds/${r1Start.body.data.roundId}/complete`, { jsonBody: {} });
    expect(r1Done.status).toBe(200);
    expect(r1Done.body.data.passed).toBe(false);
    expect(r1Done.body.data.taskStatus).toBe('FAILED');

    // Resubmit task1 & Round 2 score 92 -> capped at 85 -> PASSED & node advances to Node 2
    expect((await pmoClient.json(`/api/v1/tasks/${task1.taskId}/resubmit`, { jsonBody: { comment: '已补充架构材料' } })).status).toBe(200);
    const r2Start = await pmoClient.json<{ roundId: string; scoreCap: number }>(`/api/v1/tasks/${task1.taskId}/rounds`, {
      jsonBody: { expertUserIds: [USER_IDS.zhang_arch, USER_IDS.li_sec], artifactIds: [flowArtId], assignMode: 'MANUAL' },
    });
    expect(r2Start.status).toBe(200);
    expect(r2Start.body.data.scoreCap).toBe(85);
    expect((await submitExpertScore(zhangClient, r2Start.body.data.roundId, 92)).status).toBe(200);
    expect((await submitExpertScore(liClient, r2Start.body.data.roundId, 92)).status).toBe(200);
    const r2Done = await pmoClient.json(`/api/v1/rounds/${r2Start.body.data.roundId}/complete`, { jsonBody: {} });
    expect(r2Done.status).toBe(200);
    expect(r2Done.body.data.avgScore).toBe(92);
    expect(r2Done.body.data.finalScore).toBe(85);
    expect(r2Done.body.data.capped).toBe(true);
    expect(r2Done.body.data.passed).toBe(true);
    expect(r2Done.body.data.nodeStatus).toBe('COMPLETED');

    // Scenario 6a: Void Round 2 immediately after passing before Node 2 completes -> rolls back Node 1 to IN_REVIEW & Node 2 to NOT_STARTED
    const voidR2 = await pmoClient.json(`/api/v1/rounds/${r2Start.body.data.roundId}/withdraw`, {
      jsonBody: { reason: '发现打分材料版本号错传，撤回重评' },
    });
    expect(voidR2.status).toBe(200);
    expect(voidR2.body.data.taskStatus).toBe('FAILED');
    const projAfterVoid2 = await pmoClient.json(`/api/v1/projects/${flowProjId}`);
    expect(projAfterVoid2.body.data.project.currentNodeId).toBe(node1.nodeId);
    expect(projAfterVoid2.body.data.nodes[0].status).toBe('IN_REVIEW');
    expect(projAfterVoid2.body.data.nodes[1].status).toBe('NOT_STARTED');

    // Resubmit & pass Node 1 again (still roundNo 2 because voided round does not count)
    expect((await pmoClient.json(`/api/v1/tasks/${task1.taskId}/resubmit`, { jsonBody: {} })).status).toBe(200);
    const r2Again = await pmoClient.json<{ roundId: string; roundNo: number }>(`/api/v1/tasks/${task1.taskId}/rounds`, {
      jsonBody: { expertUserIds: [USER_IDS.zhang_arch, USER_IDS.li_sec], artifactIds: [flowArtId], assignMode: 'MANUAL' },
    });
    expect(r2Again.status).toBe(200);
    expect(r2Again.body.data.roundNo).toBe(2);
    expect((await submitExpertScore(zhangClient, r2Again.body.data.roundId, 90)).status).toBe(200);
    expect((await submitExpertScore(liClient, r2Again.body.data.roundId, 90)).status).toBe(200);
    expect((await pmoClient.json(`/api/v1/rounds/${r2Again.body.data.roundId}/complete`, { jsonBody: {} })).status).toBe(200);

    // Zero-task Node 2: submit blocked (NODE_NOT_READY), confirm succeeds and advances to Node 3!
    const badSubN2 = await pmoClient.json(`/api/v1/nodes/${node2.nodeId}/submit`, { jsonBody: {} });
    expect(badSubN2.status).toBe(409);
    expect(badSubN2.body.code).toBe('NODE_NOT_READY');

    const confirmN2 = await pmoClient.json(`/api/v1/nodes/${node2.nodeId}/confirm`, {
      jsonBody: { comment: '零评审准备节点确认完成' },
    });
    expect(confirmN2.status).toBe(200);
    expect(confirmN2.body.data.nodeStatus).toBe('COMPLETED');

    // Now that Node 2 is COMPLETED (nextNode.nodeStatus !== IN_PROGRESS), Void on Node 1 Round 2 must be blocked!
    const blockedVoidN1 = await pmoClient.json(`/api/v1/rounds/${r2Again.body.data.roundId}/withdraw`, {
      jsonBody: { reason: '试图跨已完成节点撤回' },
    });
    expect(blockedVoidN1.status).toBe(409);
    expect(blockedVoidN1.body.code).toBe('INVALID_STATE_TRANSITION');

    // Submit Node 3 and run 3 failing rounds -> TERMINATED + Project SUSPENDED
    expect((await pmoClient.json(`/api/v1/nodes/${node3.nodeId}/submit`, { jsonBody: {} })).status).toBe(200);
    let lastRound3Id = '';
    for (let roundIdx = 1; roundIdx <= 3; roundIdx++) {
      if (roundIdx > 1) {
        expect((await pmoClient.json(`/api/v1/tasks/${task3.taskId}/resubmit`, { jsonBody: {} })).status).toBe(200);
      }
      const rs = await pmoClient.json<{ roundId: string }>(`/api/v1/tasks/${task3.taskId}/rounds`, {
        jsonBody: { expertUserIds: [USER_IDS.zhang_arch, USER_IDS.li_sec], artifactIds: [flowArtId], assignMode: 'MANUAL' },
      });
      expect(rs.status).toBe(200);
      lastRound3Id = rs.body.data.roundId;
      expect((await submitExpertScore(zhangClient, lastRound3Id, 75)).status).toBe(200);
      expect((await submitExpertScore(liClient, lastRound3Id, 75)).status).toBe(200);
      const comp = await pmoClient.json(`/api/v1/rounds/${lastRound3Id}/complete`, { jsonBody: {} });
      expect(comp.status).toBe(200);
      if (roundIdx < 3) {
        expect(comp.body.data.taskStatus).toBe('FAILED');
      } else {
        expect(comp.body.data.taskStatus).toBe('TERMINATED');
        expect(comp.body.data.projectStatus).toBe('SUSPENDED');
      }
    }

    // Starting a 4th round or resubmitting on TERMINATED/SUSPENDED task returns 409 MAX_ROUNDS_REACHED / INVALID_STATE_TRANSITION
    const fourthStart = await pmoClient.json(`/api/v1/tasks/${task3.taskId}/rounds`, {
      jsonBody: { expertUserIds: [USER_IDS.zhang_arch, USER_IDS.li_sec], artifactIds: [flowArtId], assignMode: 'MANUAL' },
    });
    expect(fourthStart.status).toBe(409);
    expect(fourthStart.body.code).toBe('MAX_ROUNDS_REACHED');
    expect((await pmoClient.json(`/api/v1/tasks/${task3.taskId}/resubmit`, { jsonBody: {} })).status).toBe(409);

    // Now Void Round 3 -> restores task3 FAILED & resumes project IN_PROGRESS!
    const voidR3 = await pmoClient.json(`/api/v1/rounds/${lastRound3Id}/withdraw`, {
      jsonBody: { reason: '第3次存在计分争议，撤回并恢复项目' },
    });
    expect(voidR3.status).toBe(200);
    expect(voidR3.body.data.taskStatus).toBe('FAILED');
    expect(voidR3.body.data.projectStatus).toBe('IN_PROGRESS');

    // Resubmit task3 and run Round 3 again (roundNo still 3) and pass (90 capped at 85) -> Project COMPLETED!
    expect((await pmoClient.json(`/api/v1/tasks/${task3.taskId}/resubmit`, { jsonBody: {} })).status).toBe(200);
    const r3ReRun = await pmoClient.json<{ roundId: string; roundNo: number }>(`/api/v1/tasks/${task3.taskId}/rounds`, {
      jsonBody: { expertUserIds: [USER_IDS.zhang_arch, USER_IDS.li_sec], artifactIds: [flowArtId], assignMode: 'MANUAL' },
    });
    expect(r3ReRun.status).toBe(200);
    expect(r3ReRun.body.data.roundNo).toBe(3);
    expect((await submitExpertScore(zhangClient, r3ReRun.body.data.roundId, 90)).status).toBe(200);
    expect((await submitExpertScore(liClient, r3ReRun.body.data.roundId, 90)).status).toBe(200);
    const r3Pass = await pmoClient.json(`/api/v1/rounds/${r3ReRun.body.data.roundId}/complete`, { jsonBody: {} });
    expect(r3Pass.status).toBe(200);
    expect(r3Pass.body.data.finalScore).toBe(85);
    expect(r3Pass.body.data.passed).toBe(true);
    expect(r3Pass.body.data.projectStatus).toBe('COMPLETED');
  });

  test('Scenario 7: Security controls — forced password change, instant session revocation, 5x lock (423), Origin CSRF & SameSite=Lax', async () => {
    // SameSite=Lax & HttpOnly cookie check
    expect(pmoClient.lastSetCookie.toLowerCase()).toContain('httponly');
    expect(pmoClient.lastSetCookie.toLowerCase()).toContain('samesite=lax');

    // Origin & Referer CSRF protection over HTTP
    const badOriginRes = await pmoClient.json('/api/v1/admin/configs/upload.maxSizeMb', {
      method: 'PUT',
      headers: { Origin: 'https://attacker.invalid' },
      jsonBody: { value: 50 },
    });
    expect(badOriginRes.status).toBe(403);

    const badRefererRes = await pmoClient.json('/api/v1/admin/configs/upload.maxSizeMb', {
      method: 'PUT',
      headers: { Referer: 'https://attacker.invalid/phish' },
      omitDefaultOrigin: true,
      jsonBody: { value: 50 },
    });
    expect(badRefererRes.status).toBe(403);

    // 1. SYS_ADMIN creates user requiring forced password change
    const secCreate = await adminClient.json<{ id: string }>('/api/v1/admin/users', {
      jsonBody: {
        username: 'e2e_sec_user',
        displayName: 'E2E 安全测试员',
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
    const firstLogin = await secClient.login('e2e_sec_user', 'InitPass@2026');
    expect(firstLogin.status).toBe(200);
    expect(firstLogin.body.data.mustChangePwd).toBe(true);

    // Blocked from business endpoint until changing password
    const blockedMe = await secClient.json('/api/v1/projects');
    expect(blockedMe.status).toBe(403);
    expect(blockedMe.body.code).toBe('MUST_CHANGE_PASSWORD');

    // Change password succeeds & unlocks business endpoints
    expect(
      (
        await secClient.json('/api/v1/auth/change-password', {
          jsonBody: { oldPassword: 'InitPass@2026', newPassword: 'NewPass@2026' },
        })
      ).status,
    ).toBe(200);
    expect((await secClient.json('/api/v1/projects')).status).toBe(200);
    expect((await secClient.json('/api/v1/projects', { authMode: 'bearer' })).status).toBe(200);

    // 2. SYS_ADMIN resets password -> BOTH Cookie and Bearer tokens revoked immediately (401)
    expect(
      (
        await adminClient.json(`/api/v1/admin/users/${secUserId}/reset-password`, {
          jsonBody: { newPassword: 'ResetPass@2026' },
        })
      ).status,
    ).toBe(200);
    expect((await secClient.json('/api/v1/auth/me', { authMode: 'cookie' })).status).toBe(401);
    expect((await secClient.json('/api/v1/auth/me', { authMode: 'bearer' })).status).toBe(401);

    // Log back in with reset password & verify disabling user revokes active sessions immediately
    const relogin = await secClient.login('e2e_sec_user', 'ResetPass@2026');
    expect(relogin.status).toBe(200);
    expect(relogin.body.data.mustChangePwd).toBe(true);

    expect(
      (
        await adminClient.json(`/api/v1/admin/users/${secUserId}`, {
          method: 'PATCH',
          jsonBody: { status: 'DISABLED' },
        })
      ).status,
    ).toBe(200);
    expect((await secClient.json('/api/v1/auth/me', { authMode: 'cookie' })).status).toBe(401);
    expect((await secClient.json('/api/v1/auth/me', { authMode: 'bearer' })).status).toBe(401);

    // 3. Dedicated account lockout test: 5 consecutive wrong passwords -> 423 ACCOUNT_LOCKED
    const lockUserRes = await adminClient.json('/api/v1/admin/users', {
      jsonBody: {
        username: 'e2e_lock_user',
        displayName: 'E2E 锁定测试员',
        deptCode: 'DEPT_RD',
        industryCode: 'IND_GOV',
        platformRole: 'USER',
        isExpert: false,
        initPassword: 'ValidPass@2026',
      },
    });
    expect(lockUserRes.status).toBe(200);

    const lockClient = new CookieHttpClient(baseUrl);
    for (let i = 1; i <= 4; i++) {
      const fail = await lockClient.login('e2e_lock_user', 'WrongPass@123');
      expect(fail.status).toBe(401);
    }
    const fifthFail = await lockClient.login('e2e_lock_user', 'WrongPass@123');
    expect(fifthFail.status).toBe(423);
    expect(fifthFail.body.code).toBe('ACCOUNT_LOCKED');

    // Even valid password fails with 423 while locked
    const duringLock = await lockClient.login('e2e_lock_user', 'ValidPass@2026');
    expect(duringLock.status).toBe(423);
    expect(duringLock.body.code).toBe('ACCOUNT_LOCKED');
  });
});
