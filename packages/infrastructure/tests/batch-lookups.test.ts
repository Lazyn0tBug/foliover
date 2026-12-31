import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { SEED_PROJ1_ID, SEED_USERS } from '../../db/src/seed-data.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import { DatabaseSync } from 'node:sqlite';
import {
  DASHBOARD_ANALYSIS_HEAD_COLUMNS,
  EXECUTION_SUMMARY_COLUMNS,
} from '../src/repositories/columns.ts';
import { createRepositoryContext } from '../src/repositories/factory.ts';
import { removeTempDir } from './support/temp-dir.ts';

/** B 组：批量查询方法的边界行为（空列表、重复 id、不存在的 id、超过单块上限的 id 数）。 */
describe('仓储批量查询', () => {
  let tmpDir: string;
  let repos: RepositoryContext;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foliover-batch-lookups-'));
    repos = await createRepositoryContext({
      driver: 'sqlite',
      dbPath: path.join(tmpDir, 'batch.sqlite'),
    });
  });

  afterAll(async () => {
    await repos.maintenance.close();
    removeTempDir(tmpDir);
  });

  test('空列表直接返回空数组', async () => {
    expect(await repos.users.findUsersByIds([])).toEqual([]);
    expect(await repos.projects.findProjectsByIds([])).toEqual([]);
    expect(await repos.executions.listExecutionSummariesByActivityIds([])).toEqual([]);
    expect(await repos.executions.listActiveAssignmentsByExecutionIds([])).toEqual([]);
    expect(await repos.executions.listSubmissionsByExecutionIds([])).toEqual([]);
  });

  test('重复 id 只返回一次，不存在的 id 略过，结果与逐个查询一致', async () => {
    const [a, b] = [SEED_USERS[0]!.id, SEED_USERS[1]!.id];
    const users = await repos.users.findUsersByIds([a, b, a, crypto.randomUUID()]);
    expect(users.map((u) => u.id).sort()).toEqual([a, b].sort());
    expect(users.find((u) => u.id === a)).toEqual((await repos.users.findUserById(a))!);

    const projects = await repos.projects.findProjectsByIds([SEED_PROJ1_ID, SEED_PROJ1_ID]);
    expect(projects).toEqual([(await repos.projects.findProjectById(SEED_PROJ1_ID))!]);
  });

  test('id 数超过单块上限时分块查询并合并', async () => {
    const ids = Array.from({ length: 1200 }, () => crypto.randomUUID());
    ids[1100] = SEED_USERS[2]!.id;
    ids[3] = SEED_USERS[0]!.id;
    const users = await repos.users.findUsersByIds(ids);
    expect(users.map((u) => u.id).sort()).toEqual([SEED_USERS[0]!.id, SEED_USERS[2]!.id].sort());
  });

  test('执行节点概要按活动分组时，组内顺序与逐个查询一致，只少三份快照', async () => {
    const activities = await repos.activities.listActivitiesByProject(SEED_PROJ1_ID);
    const activityIds = activities.map((x) => x.id);
    const batched = await repos.executions.listExecutionSummariesByActivityIds(activityIds);
    expect(batched.length).toBeGreaterThan(0);
    for (const id of activityIds) {
      const single = await repos.executions.listExecutionsByActivity(id);
      const expected = single.map(
        ({ rubricSnapshot: _r, sopSnapshot: _s, materialsSnapshot: _m, ...rest }) => rest,
      );
      expect(batched.filter((e) => e.activityId === id)).toEqual(expected);
    }
    for (const e of batched) {
      expect(Object.keys(e)).not.toContain('rubricSnapshot');
      expect(Object.keys(e)).not.toContain('sopSnapshot');
      expect(Object.keys(e)).not.toContain('materialsSnapshot');
    }
    const executionIds = batched.map((e) => e.id);
    const assignments = await repos.executions.listActiveAssignmentsByExecutionIds(executionIds);
    for (const a of assignments) {
      expect(a.status).toBe('ASSIGNED');
      expect(await repos.executions.findActiveExecutionAssignment(a.executionId, a.userId)).toEqual(
        a,
      );
    }
    const submissions = await repos.executions.listSubmissionsByExecutionIds(executionIds);
    for (const s of submissions) {
      expect(await repos.executions.findExecutionSubmission(s.executionId, s.expertId)).toEqual(s);
    }
  });

  test('执行节点概要的列清单覆盖表里除三份快照以外的全部列，看板分析条目的列都存在', () => {
    const raw = new DatabaseSync(path.join(tmpDir, 'batch.sqlite'));
    try {
      const columnsOf = (table: string) =>
        (raw.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
          (c) => c.name,
        );
      const snapshots = ['rubric_snapshot_json', 'sop_snapshot', 'materials_snapshot_json'];
      expect([...EXECUTION_SUMMARY_COLUMNS].sort() as string[]).toEqual(
        columnsOf('review_execution')
          .filter((c) => !snapshots.includes(c))
          .sort(),
      );
      const analysisColumns = columnsOf('dashboard_analysis');
      for (const c of DASHBOARD_ANALYSIS_HEAD_COLUMNS) expect(analysisColumns).toContain(c);
    } finally {
      raw.close();
    }
  });

  test('按外键查询的索引已建立，并被查询用上', () => {
    const raw = new DatabaseSync(path.join(tmpDir, 'batch.sqlite'));
    try {
      const indexes = (
        raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{
          name: string;
        }>
      ).map((r) => r.name);
      expect(indexes).toContain('idx_exec_review_item_order');
      expect(indexes).toContain('uq_baseline_review');
      expect(indexes).toContain('idx_baseline_rubric');
      const plan = (sql: string) =>
        (raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>)
          .map((r) => r.detail)
          .join(' | ');
      expect(plan('SELECT id FROM review_execution WHERE review_item_id IN (?, ?)')).toContain(
        'idx_exec_review_item_order',
      );
      expect(
        plan("SELECT id FROM rubric_baseline WHERE review_id = ? AND kind = 'REVIEW'"),
      ).toContain('uq_baseline_review');
      expect(plan('SELECT id FROM rubric_baseline WHERE rubric_id IN (?, ?)')).toContain(
        'idx_baseline_rubric',
      );
    } finally {
      raw.close();
    }
  });

  test('看板分析条目只含编号、模型与时间，按生成先后倒序', async () => {
    const scope = { type: 'PROJECT' as const, projectId: SEED_PROJ1_ID };
    const scopeKey = `PROJECT:${SEED_PROJ1_ID}`;
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    for (const [i, id] of ids.entries()) {
      await repos.dashboardAnalyses.createAnalysis({
        id,
        scopeType: 'PROJECT',
        scopeKey,
        scope,
        dataFingerprint: `fp-${i}`,
        inputSnapshot: { scopeLabel: '项目', big: 'x'.repeat(1000) },
        output: { summary: `第 ${i + 1} 次`, findings: [], watchItems: [] },
        modelName: `model-${i}`,
        traceRecordId: null,
        createdBy: SEED_USERS[0]!.id,
      });
    }
    const heads = await repos.dashboardAnalyses.listAnalysisHeads(scopeKey, 10);
    expect(heads.map((h) => h.id)).toEqual([ids[1], ids[0]]);
    expect(Object.keys(heads[0]!).sort()).toEqual(['createdAt', 'id', 'modelName']);
    expect(heads[0]!.modelName).toBe('model-1');
    const full = await repos.dashboardAnalyses.findAnalysisById(ids[1]!);
    expect(full!.createdAt).toBe(heads[0]!.createdAt);
    expect(await repos.dashboardAnalyses.listAnalysisHeads(scopeKey, 1)).toHaveLength(1);
  });
});
