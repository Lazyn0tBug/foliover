import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { DatabaseSync } from 'node:sqlite';
import { SEED_MOCK_MODEL_ID, SEED_PROJ1_ID, SEED_USERS } from '../../db/src/seed-data.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../src/repositories/factory.ts';
import { removeTempDir } from './support/temp-dir.ts';

/** AI 执行记录清理用到的仓储方法：按时间取记录、取分析范围、按 id 删除。 */
describe('AI 执行记录清理的仓储方法', () => {
  let tmpDir: string;
  let dbPath: string;
  let repos: RepositoryContext;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-ai-trace-'));
    dbPath = path.join(tmpDir, 'trace.sqlite');
    repos = await createRepositoryContext({ driver: 'sqlite', dbPath });
  });

  afterAll(async () => {
    await repos.maintenance.close();
    removeTempDir(tmpDir);
  });

  async function createTrace(agentType: string, businessRefId: string | null): Promise<string> {
    const id = crypto.randomUUID();
    await repos.traces.createRunTrace({
      id,
      traceId: crypto.randomUUID(),
      agentType,
      businessRefId,
      triggeredBy: SEED_USERS[0]!.id,
      modelConfigId: SEED_MOCK_MODEL_ID,
      modelName: 'mock',
      inputSnapshot: { big: 'x'.repeat(200) },
    });
    return id;
  }

  /** 把记录的生成时间改到指定时间（SQLite 存 UTC 文本）。 */
  function backdate(id: string, iso: string): void {
    const raw = new DatabaseSync(dbPath);
    try {
      raw
        .prepare('UPDATE agent_run_trace SET created_at = ? WHERE id = ?')
        .run(iso.replace('T', ' ').slice(0, 19), id);
    } finally {
      raw.close();
    }
  }

  test('只取早于截止时间的记录，只含 id、种类与业务关联 id', async () => {
    const oldRubric = await createTrace('RUBRIC_COPILOT', 'rb-1');
    const oldDash = await createTrace('DASHBOARD_ANALYSIS', null);
    const fresh = await createTrace('RUBRIC_COPILOT', 'rb-2');
    backdate(oldRubric, '2026-01-01T00:00:00.000Z');
    backdate(oldDash, '2026-03-01T08:30:00.000Z');

    const refs = await repos.traces.listRunTraceRefsBefore('2026-06-01T00:00:00.000Z');
    const byId = new Map(refs.map((r) => [r.id, r]));
    expect(byId.get(oldRubric)).toEqual({
      id: oldRubric,
      agentType: 'RUBRIC_COPILOT',
      businessRefId: 'rb-1',
    });
    expect(byId.get(oldDash)).toEqual({
      id: oldDash,
      agentType: 'DASHBOARD_ANALYSIS',
      businessRefId: null,
    });
    expect(byId.has(fresh)).toBe(false);
    // 截止时间恰好等于生成时间时不算早于
    const exact = await repos.traces.listRunTraceRefsBefore('2026-03-01T08:30:00.000Z');
    expect(exact.map((r) => r.id)).not.toContain(oldDash);
  });

  test('按记录 id 取分析范围；删除记录后分析结果保留，引用置空', async () => {
    const traceId = await createTrace('DASHBOARD_ANALYSIS', null);
    const orphanTraceId = await createTrace('DASHBOARD_ANALYSIS', null);
    const analysisId = crypto.randomUUID();
    const scope = { type: 'PROJECT' as const, projectId: SEED_PROJ1_ID };
    await repos.dashboardAnalyses.createAnalysis({
      id: analysisId,
      scopeType: 'PROJECT',
      scopeKey: `PROJECT:${SEED_PROJ1_ID}`,
      scope,
      dataFingerprint: 'fp',
      inputSnapshot: {},
      output: { summary: '摘要', findings: [], watchItems: [] },
      modelName: 'mock',
      traceRecordId: traceId,
      createdBy: SEED_USERS[0]!.id,
    });

    expect(await repos.dashboardAnalyses.listAnalysisScopesByTraceIds([])).toEqual([]);
    expect(
      await repos.dashboardAnalyses.listAnalysisScopesByTraceIds([traceId, orphanTraceId]),
    ).toEqual([{ traceRecordId: traceId, scope }]);

    expect(await repos.traces.deleteRunTraces([])).toBe(0);
    expect(await repos.traces.deleteRunTraces([traceId, crypto.randomUUID()])).toBe(1);
    const analysis = await repos.dashboardAnalyses.findAnalysisById(analysisId);
    expect(analysis?.traceRecordId).toBeNull();
    expect(analysis?.output.summary).toBe('摘要');
    expect(await repos.dashboardAnalyses.listAnalysisScopesByTraceIds([traceId])).toEqual([]);
  });

  test('id 数超过单块上限时分块删除，返回总条数', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) ids.push(await createTrace('RUBRIC_COPILOT', null));
    const padded = [...Array.from({ length: 1100 }, () => crypto.randomUUID()), ...ids];
    expect(await repos.traces.deleteRunTraces(padded)).toBe(3);
  });
});
