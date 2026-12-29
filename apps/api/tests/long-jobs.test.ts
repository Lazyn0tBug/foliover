import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { buildSampleHybridExcelBuffer } from '../../../tests/e2e/support/sample-excel.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../../packages/infrastructure/tests/support/timeouts.ts';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { jobFetcher, pollJobUntilDone, type PolledJob } from './support/jobs.ts';
import { MISSING_ID, SEED_USER_IDS } from './support/seed.ts';
import { createReview } from './support/review-tasks.ts';

// 本文件的用例多次登录，Argon2id 每次约 0.2 秒，单独放宽超时
setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

/**
 * 长任务：评分模型 AI 调整、Excel 导入、手动备份发起即返回任务，结果写库，页面轮询取回。
 * 覆盖：结果可在事后取回、只有发起人能查、失败写入任务、中断的任务标为失败、同一对象不能并发、
 * 重新打开页面时找回最近一次任务、已结束的旧任务按保留期删除。看板分析见 dashboard-analysis.test.ts。
 */
describe('long jobs for rubric copilot and Excel import', () => {
  let api: ApiHarness;
  let pmo: string;
  let reviewId: string;

  beforeAll(async () => {
    api = await createApiHarness('long-jobs');
    pmo = await api.login('pmo');
    const created = await createReview(api, pmo, {
      title: '长任务评审',
      kindCode: 'INIT_REVIEW',
    });
    expect(created.status).toBe(200);
    reviewId = created.json.data.review.id;
  });

  afterAll(() => api.close());

  const startImport = (file: Uint8Array<ArrayBuffer>, fileName: string) => {
    const form = new FormData();
    form.set('name', '长任务导入');
    form.set('file', new File([file], fileName));
    return api.app.request(`${API_BASE}/reviews/${reviewId}/rubric/import-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}` },
      body: form,
    });
  };

  const startCopilot = () =>
    api.app.request(`${API_BASE}/reviews/${reviewId}/rubric/copilot/chat`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '把合格线调整为 85 分' }),
    });

  const startedJob = async (res: Response): Promise<PolledJob> => {
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: { job: PolledJob } }).data.job;
  };

  test('Excel import runs as a job and its result stays readable after it finishes', async () => {
    const job = await startedJob(
      await startImport(new Uint8Array(await buildSampleHybridExcelBuffer()), 'sample.xlsx'),
    );
    expect(job.kind).toBe('RUBRIC_EXCEL_IMPORT');
    expect(job.status).toBe('RUNNING');

    const done = await pollJobUntilDone(jobFetcher(api, pmo), job.id);
    expect(done.status).toBe('SUCCEEDED');
    expect(done.progress?.stage).toBe('SAVING');
    expect(done.result.applied).toBe(true);
    const importedId = done.result.rubricId as string;

    // 写入已完成：新评分模型绑定本评审，内容复制为本评审的基线，与页面是否还在轮询无关
    const rubric = await api.call<any>(pmo, 'GET', `/reviews/${reviewId}/rubric`);
    expect(rubric.json.data.boundRubricId).toBe(importedId);
    expect(rubric.json.data.baseline.baselineId).toBe(done.result.baselineId);

    // 事后再查，结果仍在
    const again = await api.call<PolledJob>(pmo, 'GET', `/jobs/${job.id}`);
    expect(again.status).toBe(200);
    expect(again.json.data.result.rubricId).toBe(importedId);
  });

  test('copilot result is kept on the job as a suggestion and does not change the rubric', async () => {
    const before = await api.call<any>(pmo, 'GET', `/reviews/${reviewId}/rubric`);
    const job = await startedJob(await startCopilot());
    expect(job.kind).toBe('RUBRIC_COPILOT');
    const done = await pollJobUntilDone(jobFetcher(api, pmo), job.id);
    expect(done.status).toBe('SUCCEEDED');
    expect(done.result.schemaJson).toBeTruthy();
    expect(done.result.preSnapshot).toBeTruthy();
    const after = await api.call<any>(pmo, 'GET', `/reviews/${reviewId}/rubric`);
    expect(after.json.data.baseline.schemaJson).toEqual(before.json.data.baseline.schemaJson);
    expect(after.json.data.baseline.revision).toBe(before.json.data.baseline.revision);
    expect(done.result.baseRevision).toBe(before.json.data.baseline.revision);
  });

  test('only the creator can read a job; other users and bad ids get NOT_FOUND', async () => {
    const job = await startedJob(await startCopilot());
    await pollJobUntilDone(jobFetcher(api, pmo), job.id);

    const admin = await api.login('admin');
    const other = await api.call(admin, 'GET', `/jobs/${job.id}`);
    expect(other.status).toBe(404);
    expect(other.json.code).toBe('NOT_FOUND');
    expect((await api.call(pmo, 'GET', `/jobs/${MISSING_ID}`)).status).toBe(404);
    expect((await api.call(pmo, 'GET', '/jobs/not-a-uuid')).status).toBe(404);
    expect((await api.call(null, 'GET', `/jobs/${job.id}`)).status).toBe(401);
  });

  test('a job that fails records the error message instead of losing it', async () => {
    // 扩展名对、内容不是 Excel：同步校验放行，解析在任务里失败
    const job = await startedJob(await startImport(new Uint8Array([1, 2, 3, 4]), 'broken.xlsx'));
    const done = await pollJobUntilDone(jobFetcher(api, pmo), job.id);
    expect(done.status).toBe('FAILED');
    expect(done.errorMessage).toBeTruthy();
    expect(done.result).toBeNull();
  });

  test('wrong file type is still rejected synchronously with 400', async () => {
    const res = await startImport(new Uint8Array([1, 2, 3]), 'notes.txt');
    expect(res.status).toBe(400);
  });

  test('a second job of the same kind on the same review is refused while one is running', async () => {
    // 直接写一条执行中的任务，模拟前一个任务还没结束
    const runningId = crypto.randomUUID();
    await api.repos.longJobs.createJob({
      id: runningId,
      kind: 'RUBRIC_COPILOT',
      targetType: 'REVIEW',
      targetId: reviewId,
      progress: { stage: 'ANALYZING' },
      traceId: 'trace-running',
      createdBy: SEED_USER_IDS.pmo,
    });
    const refused = await startCopilot();
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('JOB_IN_PROGRESS');

    // 前一个任务结束后可以再发起
    expect(
      await api.repos.longJobs.finishJob(runningId, { status: 'SUCCEEDED', result: null }),
    ).toBe(true);
    // 已结束的任务不会被再次改写
    expect(
      await api.repos.longJobs.finishJob(runningId, { status: 'FAILED', errorMessage: 'x' }),
    ).toBe(false);
    const job = await startedJob(await startCopilot());
    await pollJobUntilDone(jobFetcher(api, pmo), job.id);
  });

  test('a job whose heartbeat stopped is marked FAILED and its late result is not recorded', async () => {
    const staleId = crypto.randomUUID();
    await api.repos.longJobs.createJob({
      id: staleId,
      kind: 'RUBRIC_EXCEL_IMPORT',
      targetType: 'REVIEW',
      targetId: reviewId,
      progress: { stage: 'COMPILING' },
      traceId: 'trace-stale',
      createdBy: SEED_USER_IDS.pmo,
    });
    // 心跳时间按秒记录；等过一秒后，以 0 秒阈值把它判为中断
    await Bun.sleep(1100);
    expect(await api.repos.longJobs.failStaleJobs(0, '任务已中断')).toBeGreaterThanOrEqual(1);

    const res = await api.call<PolledJob>(pmo, 'GET', `/jobs/${staleId}`);
    expect(res.json.data.status).toBe('FAILED');
    expect(res.json.data.errorMessage).toBe('任务已中断');
    expect(
      await api.repos.longJobs.finishJob(staleId, { status: 'SUCCEEDED', result: { late: true } }),
    ).toBe(false);
    expect((await api.call<PolledJob>(pmo, 'GET', `/jobs/${staleId}`)).json.data.result).toBeNull();
  });

  test('the latest job of a kind on a target can be found again by its creator only', async () => {
    const first = await startedJob(await startCopilot());
    await pollJobUntilDone(jobFetcher(api, pmo), first.id);
    const second = await startedJob(await startCopilot());
    await pollJobUntilDone(jobFetcher(api, pmo), second.id);

    const latest = await api.call<{ job: PolledJob | null }>(
      pmo,
      'GET',
      `/jobs/latest?kind=RUBRIC_COPILOT&targetId=${reviewId}`,
    );
    expect(latest.status).toBe(200);
    expect(latest.json.data.job!.id).toBe(second.id);
    expect(latest.json.data.job!.status).toBe('SUCCEEDED');

    // 没发起过的对象、别人：都是 null（不暴露别人的任务）
    expect(
      (await api.call<any>(pmo, 'GET', `/jobs/latest?kind=RUBRIC_COPILOT&targetId=${MISSING_ID}`))
        .json.data.job,
    ).toBeNull();
    const admin = await api.login('admin');
    expect(
      (await api.call<any>(admin, 'GET', `/jobs/latest?kind=RUBRIC_COPILOT&targetId=${reviewId}`))
        .json.data.job,
    ).toBeNull();

    // 参数不对回 400；未登录回 401
    expect((await api.call(pmo, 'GET', `/jobs/latest?kind=NOPE&targetId=${reviewId}`)).status).toBe(
      400,
    );
    expect((await api.call(pmo, 'GET', '/jobs/latest?kind=RUBRIC_COPILOT')).status).toBe(400);
    expect(
      (await api.app.request(`${API_BASE}/jobs/latest?kind=RUBRIC_COPILOT&targetId=${reviewId}`))
        .status,
    ).toBe(401);
  });

  test('manual backup runs as a job; only one backup at a time', async () => {
    const admin = await api.login('admin');
    const started = await api.call<{ job: PolledJob }>(admin, 'POST', '/admin/backups/trigger', {});
    expect(started.status).toBe(200);
    expect(started.json.data.job.kind).toBe('SYSTEM_BACKUP');
    const done = await pollJobUntilDone(jobFetcher(api, admin), started.json.data.job.id);
    expect(done.status).toBe('SUCCEEDED');
    expect(String(done.result.backupFile)).toContain('foliover_');
    expect(typeof done.result.createdAt).toBe('string');

    // 业务管理员没有备份权限
    expect((await api.call(pmo, 'POST', '/admin/backups/trigger', {})).status).toBe(403);

    // 已有备份在执行时（不论谁发起）再发起回 409
    const runningId = crypto.randomUUID();
    await api.repos.longJobs.createJob({
      id: runningId,
      kind: 'SYSTEM_BACKUP',
      targetType: 'SYSTEM',
      targetId: 'DATABASE',
      progress: { stage: 'BACKING_UP' },
      traceId: 'trace-backup-running',
      createdBy: SEED_USER_IDS.pmo,
    });
    const refused = await api.call<any>(admin, 'POST', '/admin/backups/trigger', {});
    expect(refused.status).toBe(409);
    expect(refused.json.code).toBe('JOB_IN_PROGRESS');
    await api.repos.longJobs.finishJob(runningId, { status: 'SUCCEEDED', result: null });
  });

  test('finished jobs past the retention period are deleted; running ones are kept', async () => {
    const runningId = crypto.randomUUID();
    await api.repos.longJobs.createJob({
      id: runningId,
      kind: 'RUBRIC_EXCEL_IMPORT',
      targetType: 'REVIEW',
      targetId: MISSING_ID,
      progress: { stage: 'COMPILING' },
      traceId: 'trace-retention',
      createdBy: SEED_USER_IDS.pmo,
    });
    const finishedId = crypto.randomUUID();
    await api.repos.longJobs.createJob({
      id: finishedId,
      kind: 'RUBRIC_COPILOT',
      targetType: 'REVIEW',
      targetId: MISSING_ID,
      progress: null,
      traceId: 'trace-retention-2',
      createdBy: SEED_USER_IDS.pmo,
    });
    await api.repos.longJobs.finishJob(finishedId, { status: 'SUCCEEDED', result: null });
    // 结束时间按秒记录；等过一秒后，以 0 秒保留期删除
    await Bun.sleep(1100);
    expect(await api.repos.longJobs.deleteFinishedJobs(0)).toBeGreaterThanOrEqual(1);
    expect(await api.repos.longJobs.findJobById(finishedId)).toBeUndefined();
    expect((await api.repos.longJobs.findJobById(runningId))?.status).toBe('RUNNING');
    // 保留期内的不删
    expect(await api.repos.longJobs.deleteFinishedJobs(3600)).toBe(0);
    await api.repos.longJobs.finishJob(runningId, { status: 'FAILED', errorMessage: 'x' });
  });
});
