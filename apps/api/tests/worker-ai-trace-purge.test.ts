import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { onLogEvent, type LogRecord } from '../../../packages/infrastructure/src/logger.ts';
import { createTestRepositoryContext } from '../../../packages/infrastructure/tests/support/test-repos.ts';
import { purgeAiTraces } from '../../../packages/application/src/maintenance.ts';
import { log } from '../../../packages/infrastructure/src/logger.ts';
import { AI_TRACE_PURGE_RETRY_DELAY_MS, maybePurgeAiTraces } from '../../worker/src/worker.ts';

// 种子数据的 id（API 测试不引用 packages/db，直接写出）
const ADMIN_ID = '11111111-1111-4111-8111-111111111101';
const MOCK_MODEL_ID = '22222222-2222-4222-8222-222222222201';
const RUBRIC_INIT_ID = '33333333-3333-4333-8333-333333333301';
const RUBRIC_DESIGN_ID = '33333333-3333-4333-8333-333333333302';
const PROJ1_ID = '44444444-4444-4444-8444-444444444401';
const REVIEW_INIT_ID = '77777777-7777-4777-8777-777777777701';
const REVIEW_DESIGN_ID = '77777777-7777-4777-8777-777777777702';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('worker 清理 AI 执行记录', () => {
  let tmpDir: string;
  let repos: RepositoryContext;
  let prevCronHour: string | undefined;
  let prevEnabled: string | undefined;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-ai-trace-purge-'));
    prevCronHour = process.env.MAINTENANCE_CRON_HOUR;
    prevEnabled = process.env.DAILY_MAINTENANCE_ENABLED;
    process.env.MAINTENANCE_CRON_HOUR = '2';
    delete process.env.DAILY_MAINTENANCE_ENABLED;
    repos = await createTestRepositoryContext(path.join(tmpDir, 'purge.sqlite'));
  });

  afterAll(async () => {
    await repos.maintenance.close();
    if (prevCronHour === undefined) delete process.env.MAINTENANCE_CRON_HOUR;
    else process.env.MAINTENANCE_CRON_HOUR = prevCronHour;
    if (prevEnabled === undefined) delete process.env.DAILY_MAINTENANCE_ENABLED;
    else process.env.DAILY_MAINTENANCE_ENABLED = prevEnabled;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function createTrace(agentType: string, businessRefId: string | null): Promise<string> {
    const id = crypto.randomUUID();
    await repos.traces.createRunTrace({
      id,
      traceId: crypto.randomUUID(),
      agentType,
      businessRefId,
      triggeredBy: ADMIN_ID,
      modelConfigId: MOCK_MODEL_ID,
      modelName: 'mock',
      inputSnapshot: {},
    });
    return id;
  }

  async function createAnalysis(
    traceRecordId: string,
    scope:
      | { type: 'OVERVIEW'; reviewId?: string | null; batchId?: string | null }
      | { type: 'PROJECT'; projectId: string },
  ): Promise<string> {
    const id = crypto.randomUUID();
    await repos.dashboardAnalyses.createAnalysis({
      id,
      scopeType: scope.type,
      scopeKey: `${scope.type}:${id}`,
      scope,
      dataFingerprint: 'fp',
      inputSnapshot: {},
      output: { summary: '摘要', findings: [], watchItems: [] },
      modelName: 'mock',
      traceRecordId,
      createdBy: ADMIN_ID,
    });
    return id;
  }

  test('只清除对到已关闭评审的记录，分析结果保留，写一条审计', async () => {
    await repos.reviews.updateReview(REVIEW_DESIGN_ID, { status: 'CLOSED' });

    const rubricClosed = await createTrace('RUBRIC_COPILOT', RUBRIC_DESIGN_ID);
    const rubricOpen = await createTrace('RUBRIC_COPILOT', RUBRIC_INIT_ID);
    const rubricUnused = await createTrace('RUBRIC_COPILOT', crypto.randomUUID());
    const dashClosed = await createTrace('DASHBOARD_ANALYSIS', null);
    const dashOpen = await createTrace('DASHBOARD_ANALYSIS', null);
    const dashProject = await createTrace('DASHBOARD_ANALYSIS', null);
    const dashFailed = await createTrace('DASHBOARD_ANALYSIS', null);
    const analysisClosed = await createAnalysis(dashClosed, {
      type: 'OVERVIEW',
      reviewId: REVIEW_DESIGN_ID,
    });
    await createAnalysis(dashOpen, { type: 'OVERVIEW', reviewId: REVIEW_INIT_ID });
    await createAnalysis(dashProject, { type: 'PROJECT', projectId: PROJ1_ID });

    // 生成时间都是现在；把“现在”放到 100 天后，这些记录就都超过了保留期
    const now = new Date(Date.now() + 100 * DAY_MS);
    const result = await purgeAiTraces({ repos, traceId: crypto.randomUUID(), log }, now);
    expect(result.purged).toBe(2);
    expect(result.purgedByType).toEqual({ RUBRIC_COPILOT: 1, DASHBOARD_ANALYSIS: 1 });
    expect(result.keptCount).toBe(5);

    const left = new Set(
      (await repos.traces.listRunTraceRefsBefore(now.toISOString())).map((r) => r.id),
    );
    expect(left.has(rubricClosed)).toBe(false);
    expect(left.has(dashClosed)).toBe(false);
    for (const id of [rubricOpen, rubricUnused, dashOpen, dashProject, dashFailed]) {
      expect(left.has(id)).toBe(true);
    }
    const analysis = await repos.dashboardAnalyses.findAnalysisById(analysisClosed);
    expect(analysis?.traceRecordId).toBeNull();
    expect(analysis?.output.summary).toBe('摘要');

    const audits = await repos.admin.listAuditLogs({
      action: 'AI_TRACE_PURGE',
      page: 1,
      pageSize: 10,
    });
    expect(audits.total).toBe(1);
    expect(audits.items[0]!.targetType).toBe('AGENT_RUN_TRACE');

    // 再跑一次没有可清除的：不再写审计
    const again = await purgeAiTraces({ repos, traceId: crypto.randomUUID(), log }, now);
    expect(again.purged).toBe(0);
    expect(
      (await repos.admin.listAuditLogs({ action: 'AI_TRACE_PURGE', page: 1, pageSize: 10 })).total,
    ).toBe(1);
  });

  test('每 15 天跑一次，只在维护钟点之后，关闭每日维护时不跑', async () => {
    const day0 = new Date(2031, 0, 1, 3, 0, 0);
    expect((await maybePurgeAiTraces(repos, day0)).ran).toBe(true);

    expect((await maybePurgeAiTraces(repos, new Date(day0.getTime() + 14 * DAY_MS))).ran).toBe(
      false,
    );

    const day15Early = new Date(2031, 0, 16, 1, 0, 0);
    expect((await maybePurgeAiTraces(repos, day15Early)).ran).toBe(false);

    process.env.DAILY_MAINTENANCE_ENABLED = 'false';
    try {
      expect((await maybePurgeAiTraces(repos, new Date(2031, 0, 16, 3, 0, 0))).ran).toBe(false);
    } finally {
      delete process.env.DAILY_MAINTENANCE_ENABLED;
    }
    expect((await maybePurgeAiTraces(repos, new Date(2031, 0, 16, 3, 0, 0))).ran).toBe(true);
  });

  test('失败记 error ai_trace.purge_failed，30 分钟内不再重试，之后再试', async () => {
    let attempts = 0;
    const failing = {
      admin: { getConfigValue: async (_k: string, fallback: unknown) => fallback },
      traces: {
        listRunTraceRefsBefore: async () => {
          attempts += 1;
          throw new Error('db down');
        },
      },
      dashboardAnalyses: { listAnalysisScopesByTraceIds: async () => [] },
    } as unknown as RepositoryContext;

    // 用很早的日期，避免影响按真实时间跑的其他测试
    const first = new Date(2020, 0, 1, 3, 0, 0);
    const records: LogRecord[] = [];
    const off = onLogEvent((r) => records.push(r));
    try {
      expect((await maybePurgeAiTraces(failing, first)).ran).toBe(false);
      expect(attempts).toBe(1);
      await maybePurgeAiTraces(failing, new Date(first.getTime() + 60_000));
      expect(attempts).toBe(1);
      await maybePurgeAiTraces(
        failing,
        new Date(first.getTime() + AI_TRACE_PURGE_RETRY_DELAY_MS + 1),
      );
      expect(attempts).toBe(2);
    } finally {
      off();
    }
    const failed = records.filter((r) => r.event === 'ai_trace.purge_failed');
    expect(failed).toHaveLength(2);
    expect(failed[0]!.level).toBe('error');
    expect((failed[0]!.fields.err as Error).message).toBe('db down');
    expect(typeof failed[0]!.fields.nextAttemptAt).toBe('string');
  });
});
