import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'pathe';
import { SEED_PROJ1_ID, SEED_USERS } from '../../db/src/seed-data.ts';
import type { RepositoryContext } from '../../domain/src/ports/repository-context.ts';
import { createRepositoryContext } from '../src/repositories/factory.ts';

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
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('空列表直接返回空数组', async () => {
    expect(await repos.admin.findUsersByIds([])).toEqual([]);
    expect(await repos.projects.findProjectsByIds([])).toEqual([]);
    expect(await repos.executions.listExecutionsByActivityIds([])).toEqual([]);
    expect(await repos.executions.listActiveAssignmentsByExecutionIds([])).toEqual([]);
    expect(await repos.executions.listSubmissionsByExecutionIds([])).toEqual([]);
  });

  test('重复 id 只返回一次，不存在的 id 略过，结果与逐个查询一致', async () => {
    const [a, b] = [SEED_USERS[0]!.id, SEED_USERS[1]!.id];
    const users = await repos.admin.findUsersByIds([a, b, a, crypto.randomUUID()]);
    expect(users.map((u) => u.id).sort()).toEqual([a, b].sort());
    expect(users.find((u) => u.id === a)).toEqual((await repos.admin.findUserById(a))!);

    const projects = await repos.projects.findProjectsByIds([SEED_PROJ1_ID, SEED_PROJ1_ID]);
    expect(projects).toEqual([(await repos.projects.findProjectById(SEED_PROJ1_ID))!]);
  });

  test('id 数超过单块上限时分块查询并合并', async () => {
    const ids = Array.from({ length: 1200 }, () => crypto.randomUUID());
    ids[1100] = SEED_USERS[2]!.id;
    ids[3] = SEED_USERS[0]!.id;
    const users = await repos.admin.findUsersByIds(ids);
    expect(users.map((u) => u.id).sort()).toEqual([SEED_USERS[0]!.id, SEED_USERS[2]!.id].sort());
  });

  test('执行节点按活动分组时，组内顺序与逐个查询一致', async () => {
    const activities = await repos.activities.listActivitiesByProject(SEED_PROJ1_ID);
    const activityIds = activities.map((x) => x.id);
    const batched = await repos.executions.listExecutionsByActivityIds(activityIds);
    for (const id of activityIds) {
      const single = await repos.executions.listExecutionsByActivity(id);
      expect(batched.filter((e) => e.activityId === id)).toEqual(single);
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
});
