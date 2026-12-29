import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { buildSampleHybridExcelBuffer } from '../../../tests/e2e/support/sample-excel.ts';
import { ARGON2_HEAVY_TIMEOUT_MS } from '../../../packages/infrastructure/tests/support/timeouts.ts';
import { API_BASE, createApiHarness, type ApiHarness } from './support/api-harness.ts';
import { jobFetcher, pollJobUntilDone, settleJobResponse, type PolledJob } from './support/jobs.ts';
import { importReviewExcel } from './support/review-steps.ts';
import { SEED_BASELINE_INIT_ID } from './support/seed.ts';
import { createReview } from './support/review-tasks.ts';

setDefaultTimeout(ARGON2_HEAVY_TIMEOUT_MS);

/**
 * 评分模型页与评审基线的完整生命周期测试：
 * - 手工新建评分模型、空基线不可确认、修改改名、修订号冲突、多次确认与可选用列表确认状态；
 * - 评分模型页导入 Excel（applied: false、未绑定评审）与 AI 对话调整初始基线（只返回建议）；
 * - 评审里导入绑定评分模型：绑定期间初始基线只读、评审每次确认同步初始基线、改选后解除绑定并保留模型；
 * - 评审里导入期间他人保存导致未应用（applied: false）：不覆盖评审基线，新模型立即可在可选列表改选。
 */
describe('rubric model initial baseline, binding sync and unapplied review import', () => {
  let api: ApiHarness;
  let pmo: string;
  let expert: string;
  let sampleXlsx: Buffer;

  const validSchema = (title = '方案可行性') => ({
    schemaVersion: '3.0' as const,
    scoreStep: 0.5,
    requireOverallComment: true,
    verdictRule: { passScore: 60 },
    defaultRetryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] },
    dimensions: [
      {
        dimensionId: 'dim_1',
        title: '核心维度',
        items: [
          {
            itemId: 'item_1',
            title,
            categoryTag: 'SCORE',
            sopAnchor: 'item_1',
            scoring: { method: 'EXPERT_SCORE' as const, maxScore: 100 },
          },
        ],
      },
    ],
  });

  beforeAll(async () => {
    api = await createApiHarness('rubric-baselines-lifecycle');
    pmo = await api.login('pmo');
    expert = await api.login('zhang_arch');
    sampleXlsx = await buildSampleHybridExcelBuffer();
  });

  afterAll(async () => {
    await api.close();
  });

  test('initial baseline lifecycle: create empty, edit/rename, version conflict, multiple confirms and selectable status', async () => {
    // 专家无权新建
    expect((await api.call(expert, 'POST', '/rubrics', { name: '无权新建' })).status).toBe(403);

    const created = await api.call<any>(pmo, 'POST', '/rubrics', { name: '手工评分模型' });
    expect(created.status).toBe(200);
    const rubricId = created.json.data.rubricId as string;
    const initialBaselineId = created.json.data.baselineId as string;
    expect(created.json.data).toMatchObject({
      kind: 'INITIAL',
      revision: 1,
      boundReviewId: null,
      confirmation: { current: false },
    });

    // 空的初始基线不能直接确认
    const emptyConfirm = await api.call(
      pmo,
      'POST',
      `/rubrics/${rubricId}/initial-baseline/confirm`,
      {
        revision: 1,
      },
    );
    expect(emptyConfirm.status).toBe(400);

    // 可选用列表显示初始基线为未确认
    const selBefore = await api.call<any>(pmo, 'GET', '/rubric-baselines/selectable');
    expect(selBefore.status).toBe(200);
    expect(
      selBefore.json.data.items.find((b: any) => b.baselineId === initialBaselineId),
    ).toMatchObject({ kind: 'INITIAL', confirmed: false, name: '手工评分模型' });

    // 修改内容并改名：修订号加一；过时修订号被拒绝（409 VERSION_CONFLICT）
    const saved = await api.call<any>(pmo, 'PUT', `/rubrics/${rubricId}/initial-baseline`, {
      revision: 1,
      name: '手工评分模型（已改名）',
      schemaJson: validSchema('方案完整性'),
      sopMarkdown: '## 说明',
    });
    expect(saved.status).toBe(200);
    expect(saved.json.data.revision).toBe(2);

    const staleSave = await api.call(pmo, 'PUT', `/rubrics/${rubricId}/initial-baseline`, {
      revision: 1,
      schemaJson: validSchema('过时保存'),
    });
    expect(staleSave.status).toBe(409);
    expect(staleSave.json.code).toBe('VERSION_CONFLICT');

    const staleConfirm = await api.call(
      pmo,
      'POST',
      `/rubrics/${rubricId}/initial-baseline/confirm`,
      { revision: 1 },
    );
    expect(staleConfirm.status).toBe(409);
    expect(staleConfirm.json.code).toBe('VERSION_CONFLICT');

    // 确认后，可选用列表里标为已确认；再修改后失效，可再次确认
    const confirmed1 = await api.call<any>(
      pmo,
      'POST',
      `/rubrics/${rubricId}/initial-baseline/confirm`,
      { revision: 2 },
    );
    expect(confirmed1.status).toBe(200);
    expect(confirmed1.json.data.confirmation.current).toBe(true);

    const selAfter = await api.call<any>(pmo, 'GET', '/rubric-baselines/selectable');
    expect(
      selAfter.json.data.items.find((b: any) => b.baselineId === initialBaselineId),
    ).toMatchObject({ kind: 'INITIAL', confirmed: true, name: '手工评分模型（已改名）' });

    const saved2 = await api.call<any>(pmo, 'PUT', `/rubrics/${rubricId}/initial-baseline`, {
      revision: 2,
      schemaJson: validSchema('方案完整性（二次修改）'),
    });
    expect(saved2.status).toBe(200);
    expect(saved2.json.data.revision).toBe(3);
    expect(
      (await api.call<any>(pmo, 'GET', `/rubrics/${rubricId}`)).json.data.confirmation.current,
    ).toBe(false);

    const confirmed2 = await api.call<any>(
      pmo,
      'POST',
      `/rubrics/${rubricId}/initial-baseline/confirm`,
      { revision: 3 },
    );
    expect(confirmed2.status).toBe(200);
    expect(confirmed2.json.data.confirmation).toMatchObject({
      current: true,
      confirmedRevision: 3,
    });
  });

  test('rubrics page Excel import and initial baseline copilot job', async () => {
    const form = new FormData();
    form.set('name', '评分模型页独立导入');
    form.set('file', new File([new Uint8Array(sampleXlsx)], 'standalone.xlsx'));
    const started = await api.app.request(`${API_BASE}/rubrics/import-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}` },
      body: form,
    });
    const res = await settleJobResponse(jobFetcher(api, pmo), started);
    expect(res.status).toBe(200);
    const imported = ((await res.json()) as { data: any }).data;
    expect(imported.applied).toBe(false);
    expect(imported.rubricId).toBeTruthy();
    expect(imported.baselineId).toBeTruthy();

    const detail = await api.call<any>(pmo, 'GET', `/rubrics/${imported.rubricId}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data).toMatchObject({
      baselineId: imported.baselineId,
      kind: 'INITIAL',
      name: '评分模型页独立导入',
      boundReviewId: null,
      revision: 1,
      confirmation: { current: false },
    });

    // 评分模型页发起 AI 对话调整初始基线：长任务返回建议与 baseRevision，不直接写库
    const chatStarted = await api.app.request(
      `${API_BASE}/rubrics/${imported.rubricId}/copilot/chat`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${pmo}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: '把合格线调整为 75 分' }),
      },
    );
    expect(chatStarted.status).toBe(200);
    const chatJob = ((await chatStarted.json()) as { data: { job: PolledJob } }).data.job;
    const chatDone = await pollJobUntilDone(jobFetcher(api, pmo), chatJob.id);
    expect(chatDone.status).toBe('SUCCEEDED');
    expect((chatDone.result as any).baseRevision).toBe(1);
    expect(
      (await api.call<any>(pmo, 'GET', `/rubrics/${imported.rubricId}`)).json.data.revision,
    ).toBe(1);
  });

  test('bound rubric is read-only on rubrics page, syncs on every review confirm, and unbinds on reselect', async () => {
    const rev = await createReview(api, pmo, {
      title: '绑定同步测试评审',
      kindCode: 'INIT_REVIEW',
    });
    expect(rev.status).toBe(200);
    const reviewId = rev.json.data.review.id as string;

    const importedRes = await importReviewExcel(
      api,
      pmo,
      reviewId,
      '绑定评分模型',
      sampleXlsx,
      'bound.xlsx',
    );
    expect(importedRes.status).toBe(200);
    const imported = ((await importedRes.json()) as { data: any }).data;
    expect(imported.applied).toBe(true);
    const boundRubricId = imported.rubricId as string;

    // 绑定期间在评分模型页不能修改、确认、对话或删除
    const boundEdit = await api.call(pmo, 'PUT', `/rubrics/${boundRubricId}/initial-baseline`, {
      revision: 1,
      schemaJson: validSchema('企图绕过评审修改'),
    });
    expect(boundEdit.status).toBe(409);
    expect(boundEdit.json.code).toBe('RUBRIC_BOUND_TO_REVIEW');

    const boundConfirm = await api.call(
      pmo,
      'POST',
      `/rubrics/${boundRubricId}/initial-baseline/confirm`,
      { revision: 1 },
    );
    expect(boundConfirm.status).toBe(409);
    expect(boundConfirm.json.code).toBe('RUBRIC_BOUND_TO_REVIEW');

    const boundCopilot = await api.call(pmo, 'POST', `/rubrics/${boundRubricId}/copilot/chat`, {
      message: '改及格线',
    });
    expect(boundCopilot.status).toBe(409);
    expect(boundCopilot.json.code).toBe('RUBRIC_BOUND_TO_REVIEW');

    const boundDelete = await api.call(pmo, 'DELETE', `/rubrics/${boundRubricId}`);
    expect(boundDelete.status).toBe(409);
    expect(boundDelete.json.code).toBe('RUBRIC_IN_USE');

    // 在评审里修改并确认：同步到绑定评分模型的初始基线，并标为已确认
    const current = (await api.call<any>(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data
      .baseline;
    const editedSchema = structuredClone(current.schemaJson);
    editedSchema.dimensions[0].items[0].title = '评审确认同步项';
    const saved = await api.call<any>(pmo, 'PUT', `/reviews/${reviewId}/rubric`, {
      revision: current.revision,
      schemaJson: editedSchema,
    });
    expect(saved.status).toBe(200);
    expect(
      (
        await api.call(pmo, 'POST', `/reviews/${reviewId}/rubric/confirm`, {
          revision: saved.json.data.revision,
        })
      ).status,
    ).toBe(200);

    const syncedInitial = (await api.call<any>(pmo, 'GET', `/rubrics/${boundRubricId}`)).json.data;
    expect(syncedInitial.confirmation.current).toBe(true);
    expect(syncedInitial.schemaJson.dimensions[0].items[0].title).toBe('评审确认同步项');

    // 评审改选其他基线后，原模型解除绑定且保留，此后可在评分模型页修改
    const switched = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      baselineId: SEED_BASELINE_INIT_ID,
    });
    expect(switched.status).toBe(200);

    const unbound = (await api.call<any>(pmo, 'GET', `/rubrics/${boundRubricId}`)).json.data;
    expect(unbound.boundReviewId).toBeNull();

    const editableAfterUnbind = await api.call<any>(
      pmo,
      'PUT',
      `/rubrics/${boundRubricId}/initial-baseline`,
      {
        revision: unbound.revision,
        schemaJson: validSchema('解绑后在评分模型页修改'),
      },
    );
    expect(editableAfterUnbind.status).toBe(200);
  });

  test('review Excel import returns applied=false if baseline changed during import, and new model is immediately selectable', async () => {
    const rev = await createReview(api, pmo, {
      title: '并发导入未应用测试评审',
      kindCode: 'INIT_REVIEW',
      baselineId: SEED_BASELINE_INIT_ID,
    });
    expect(rev.status).toBe(200);
    const reviewId = rev.json.data.review.id as string;
    const before = (await api.call<any>(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data
      .baseline;

    // 发起评审导入长任务（记录 baseRevision = 1）
    const form = new FormData();
    form.set('name', '并发冲突的新评分模型');
    form.set('file', new File([new Uint8Array(sampleXlsx)], 'concurrent.xlsx'));
    const started = await api.app.request(`${API_BASE}/reviews/${reviewId}/rubric/import-excel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${pmo}` },
      body: form,
    });
    expect(started.status).toBe(200);
    const job = ((await started.json()) as { data: { job: PolledJob } }).data.job;

    // 导入后台编译期间，有人保存了本评审的临时基线（修订号 1 -> 2）
    const concurrentEdit = structuredClone(before.schemaJson);
    concurrentEdit.dimensions[0].items[0].title = '导入期间他人保存的内容';
    const saved = await api.call<any>(pmo, 'PUT', `/reviews/${reviewId}/rubric`, {
      revision: before.revision,
      schemaJson: concurrentEdit,
    });
    expect(saved.status).toBe(200);
    expect(saved.json.data.revision).toBe(2);

    // 等待导入任务完成：不覆盖评审基线，applied 为 false，返回新建评分模型的初始基线编号
    const done = await pollJobUntilDone(jobFetcher(api, pmo), job.id);
    expect(done.status).toBe('SUCCEEDED');
    const result = done.result as { rubricId: string; baselineId: string; applied: boolean };
    expect(result.applied).toBe(false);

    // 本评审的临时基线保持他人保存的内容，没有被覆盖
    const after = (await api.call<any>(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data;
    expect(after.boundRubricId).toBeNull();
    expect(after.baseline.revision).toBe(2);
    expect(after.baseline.schemaJson.dimensions[0].items[0].title).toBe('导入期间他人保存的内容');

    // 新导入的评分模型已保留且未绑定，它的初始基线立即可在可选用列表里看到并改选
    const selectable = (
      await api.call<any>(pmo, 'GET', '/rubric-baselines/selectable?kindCode=INIT_REVIEW')
    ).json.data.items as any[];
    expect(selectable.find((b) => b.baselineId === result.baselineId)).toMatchObject({
      rubricId: result.rubricId,
      kind: 'INITIAL',
      confirmed: false,
      name: '并发冲突的新评分模型',
    });

    const reselected = await api.call(pmo, 'PATCH', `/reviews/${reviewId}`, {
      baselineId: result.baselineId,
    });
    expect(reselected.status).toBe(200);
    const afterReselect = (await api.call<any>(pmo, 'GET', `/reviews/${reviewId}/rubric`)).json.data
      .baseline;
    expect(afterReselect.copiedFromBaselineId).toBe(result.baselineId);
    expect(afterReselect.rubricId).toBe(result.rubricId);
  });
});
