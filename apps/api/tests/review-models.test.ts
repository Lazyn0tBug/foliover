import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createApiHarness, type ApiHarness } from './support/api-harness.ts';

describe('review models', () => {
  let api: ApiHarness;
  let pmo: string;
  let chen: string;

  beforeAll(async () => {
    api = await createApiHarness('reviewModels');
    pmo = await api.login('pmo');
    chen = await api.login('chen_dev');
  });

  afterAll(async () => {
    await api.close();
  });

  test('three preset review models come with the migration', async () => {
    const res = await api.call(chen, 'GET', '/review-models');
    expect(res.status).toBe(200);
    const models = res.json.data.reviewModels as any[];
    expect(models.map((m) => [m.code, m.name, m.nature, m.reviewMode, m.maxRounds])).toEqual([
      ['ACCEPTANCE_REVIEW', '验收评审模型', 'DECISIVE', 'FORMAL_MEETING', 2],
      ['DOCUMENT_REVIEW', '文档评审模型', 'DECISIVE', 'EXPERT_GROUP', 3],
      ['ADVISORY_REVIEW', '建议性评审模型', 'ADVISORY', 'FORMAL_MEETING', null],
    ]);
    expect(models.map((m) => m.scoreCaps)).toEqual([[null, 80], [null, 85, 85], []]);
    expect(models.every((m) => !('allowRevoke' in m))).toBe(true);
    expect(models.map((m) => m.confirmBasis)).toEqual([
      'SIGNED_MATERIAL',
      'SCORE_RESULT',
      'SCORE_RESULT',
    ]);
    // 专家人数是日常安排，评审模型里没有
    expect(models.every((m) => m.requiredExperts === undefined)).toBe(true);
  });

  test('a biz admin adds a model; the code is written by the system', async () => {
    const created = await api.call(pmo, 'POST', '/review-models', {
      name: '专项评审模型',
      nature: 'DECISIVE',
      reviewMode: 'EXPERT_GROUP',
      maxRounds: 2,
      scoreCaps: [null, 90],
      confirmBasis: 'SCORE_RESULT',
    });
    expect(created.status).toBe(200);
    expect(created.json.data).toMatchObject({
      code: 'RM_001',
      name: '专项评审模型',
      scoreCaps: [null, 90],
      isActive: true,
    });

    const id = created.json.data.id as string;
    const changed = await api.call(pmo, 'PATCH', `/review-models/${id}`, {
      maxRounds: 3,
      scoreCaps: [null, 90, 80],
    });
    expect(changed.status).toBe(200);
    expect(changed.json.data.scoreCaps).toEqual([null, 90, 80]);
    expect(changed.json.data.name).toBe('专项评审模型');
    const audit = await api.call(
      pmo,
      'GET',
      `/admin/audit-logs?action=REVIEW_MODEL_UPDATED&targetId=${id}&pageSize=50`,
    );
    expect(audit.status).toBe(200);
    const entry = (audit.json.data.items as any[])[0];
    expect(entry.diffSnapshot.before.maxRounds).toBe(2);
    expect(entry.diffSnapshot.after.maxRounds).toBe(3);

    // 停用后默认列表里不再出现，带 includeInactive 时仍在
    const off = await api.call(pmo, 'PATCH', `/review-models/${id}`, { isActive: false });
    expect(off.json.data.isActive).toBe(false);
    const active = (await api.call(pmo, 'GET', '/review-models')).json.data.reviewModels as any[];
    expect(active.some((m) => m.id === id)).toBe(false);
    const all = (await api.call(pmo, 'GET', '/review-models?includeInactive=true')).json.data
      .reviewModels as any[];
    expect(all.find((m) => m.id === id).isActive).toBe(false);

    const second = await api.call(pmo, 'POST', '/review-models', {
      name: '第二个',
      nature: 'ADVISORY',
      reviewMode: 'FORMAL_MEETING',
      maxRounds: 1,
      confirmBasis: 'SCORE_RESULT',
    });
    expect(second.json.data.code).toBe('RM_002');
  });

  test('the rules of editReviewModel block bad input', async () => {
    const base = {
      name: '坏模型',
      nature: 'DECISIVE',
      reviewMode: 'FORMAL_MEETING',
      maxRounds: 2,
      confirmBasis: 'SCORE_RESULT',
    };
    // 建议性评审不限次数、不设上限：提交的次数与上限不保存
    const advisory = await api.call(pmo, 'POST', '/review-models', {
      ...base,
      name: '建议性的',
      nature: 'ADVISORY',
      scoreCaps: [null, 80],
    });
    expect(advisory.status).toBe(200);
    expect(advisory.json.data).toMatchObject({ maxRounds: null, scoreCaps: [] });
    const decisiveWithoutRounds = await api.call(pmo, 'POST', '/review-models', {
      ...base,
      maxRounds: null,
    });
    expect(decisiveWithoutRounds.status).toBe(400);
    const tooManyCaps = await api.call(pmo, 'POST', '/review-models', {
      ...base,
      scoreCaps: [null, 80, 70],
    });
    expect(tooManyCaps.status).toBe(400);
    const noRounds = await api.call(pmo, 'POST', '/review-models', { ...base, maxRounds: 0 });
    expect(noRounds.status).toBe(400);

    const models = (await api.call(pmo, 'GET', '/review-models')).json.data.reviewModels as any[];
    // 建议性评审改成决定性，须给出最多次数
    const advisoryPreset = models.find((m) => m.code === 'ADVISORY_REVIEW');
    const toDecisive = await api.call(pmo, 'PATCH', `/review-models/${advisoryPreset.id}`, {
      nature: 'DECISIVE',
    });
    expect(toDecisive.status).toBe(400);
    const missing = await api.call(
      pmo,
      'PATCH',
      '/review-models/00000000-0000-4000-8000-000000000000',
      { name: 'x' },
    );
    expect(missing.status).toBe(404);
  });

  test('the system parameter review.maxRoundsLimit bounds the rounds of new or changed models', async () => {
    const admin = await api.login('admin');
    const base = {
      name: '次数上限测试',
      nature: 'DECISIVE',
      reviewMode: 'FORMAL_MEETING',
      confirmBasis: 'SCORE_RESULT',
    };
    const eleven = await api.call(pmo, 'POST', '/review-models', { ...base, maxRounds: 11 });
    expect(eleven.status).toBe(400);
    expect(eleven.json.message).toContain('1~10');
    const five = await api.call(pmo, 'POST', '/review-models', { ...base, maxRounds: 5 });
    expect(five.status).toBe(200);

    const set = await api.call(admin, 'PUT', '/admin/configs/review.maxRoundsLimit', { value: 3 });
    expect(set.status).toBe(200);
    try {
      const four = await api.call(pmo, 'POST', '/review-models', { ...base, maxRounds: 4 });
      expect(four.status).toBe(400);
      expect(four.json.message).toContain('1~3');
      // 调低上限后，已有的模型改别的属性不受影响，改次数才按新上限
      const id = five.json.data.id as string;
      const renamed = await api.call(pmo, 'PATCH', `/review-models/${id}`, { name: '改名' });
      expect(renamed.status).toBe(200);
      const more = await api.call(pmo, 'PATCH', `/review-models/${id}`, { maxRounds: 6 });
      expect(more.status).toBe(400);
    } finally {
      await api.call(admin, 'PUT', '/admin/configs/review.maxRoundsLimit', { value: 10 });
    }
  });

  test('only biz admins maintain review models', async () => {
    const res = await api.call(chen, 'POST', '/review-models', {
      name: 'x',
      nature: 'DECISIVE',
      reviewMode: 'FORMAL_MEETING',
      maxRounds: 1,
      confirmBasis: 'SCORE_RESULT',
    });
    expect(res.status).toBe(403);
  });
});
