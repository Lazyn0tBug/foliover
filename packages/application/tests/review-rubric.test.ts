import { describe, expect, test } from 'bun:test';
import {
  confirmReviewRubric,
  releaseRubricEditLock,
  takeRubricEditLock,
  updateReviewRubric,
} from '../src/review-rubric.ts';
import { listFormulaErrors } from '../../domain/src/activities/review/rubric-model.ts';
import type { Review, RubricRecord } from '../../domain/src/activities/review/types.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import { expectDomainError, fakeUseCaseContext, fakeUser } from './support/fake-context.ts';

// 评审评分模型的修改锁与确认：谁能取锁、何时写审计、没锁或公式有错时拒绝、第一次修改复制新版本。
// 锁的到期判断本身在领域层（rubric-model.ts）测；这里测用例怎样组合读取、写入与审计。

const PMO = fakeUser({ id: 'pmo', displayName: '业务管理员', platformRole: 'BIZ_ADMIN' });
const PMO2 = fakeUser({ id: 'pmo2', displayName: '另一位业务管理员', platformRole: 'BIZ_ADMIN' });
const EXPERT = fakeUser({ id: 'expert', isExpert: true });

const MINUTE = 60_000;
const inMinutes = (n: number) => new Date(Date.now() + n * MINUTE).toISOString();

const schema: HybridRubricSchemaDTO = {
  schemaVersion: '3.0',
  scoreStep: 0.5,
  requireOverallComment: false,
  verdictRule: { passScore: 60 },
  defaultRetryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [100, 90] },
  dimensions: [
    {
      dimensionId: 'dim_main',
      title: '核心评审',
      maxScore: 100,
      items: [
        {
          itemId: 'item_score',
          title: '综合方案评分',
          sopAnchor: 'item_score',
          scoring: { method: 'EXPERT_SCORE', maxScore: 100 },
        },
        {
          itemId: 'item_cov',
          title: '测试覆盖率',
          sopAnchor: 'item_cov',
          scoring: { method: 'OBJECTIVE', kind: 'PASS_FAIL', unit: '个', formula: '完成率 >= 80' },
        },
      ],
    },
  ],
};

/** 同一模型，但客观项公式写错了（保存允许，确认不允许）。 */
const brokenSchema: HybridRubricSchemaDTO = structuredClone(schema);
(brokenSchema.dimensions[0].items[1].scoring as { formula: string }).formula = '完成率 >=';

function makeReview(patch: Partial<Review> = {}): Review {
  return {
    id: 'rv-1',
    reviewCode: 'RV-1',
    title: '立项评审',
    kindCode: 'INIT_REVIEW',
    stageCode: 'INITIATION',
    rubricId: 'rb-1',
    rubricOwned: false,
    rubricConfirmedBy: null,
    rubricConfirmedAt: null,
    derivedFromReviewId: null,
    rubricLockUserId: null,
    rubricLockExpiresAt: null,
    materials: [],
    status: 'PLANNING',
    dispatchParams: null,
    createdBy: 'pmo',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  };
}

function makeRubric(patch: Partial<RubricRecord> = {}): RubricRecord {
  return {
    id: 'rb-1',
    code: 'RB-INIT',
    name: '立项评分模型',
    version: 1,
    completedAt: '2026-11-01T00:00:00.000Z',
    sourceType: 'MANUAL',
    sourceMetaJson: {},
    schemaJson: schema,
    sopMarkdown: '# 评审说明',
    createdBy: 'pmo',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...patch,
  };
}

/** 一个评审与它所选评分模型的内存仓储；updateReview 按端口约定应用补丁。 */
function setup(
  options: { actor?: typeof PMO; review?: Partial<Review>; rubric?: Partial<RubricRecord> } = {},
) {
  const review = makeReview(options.review);
  const rubrics = new Map<string, RubricRecord>([['rb-1', makeRubric(options.rubric)]]);
  const reviewUpdates: Array<Parameters<RepositoryBundle['reviews']['updateReview']>[1]> = [];
  const specs: Array<{ activityId: string; rubricId: string | null }> = [];
  const users = new Map([PMO, PMO2, EXPERT].map((u) => [u.id, u]));

  const { ctx, recorded } = fakeUseCaseContext({
    actor: options.actor ?? PMO,
    repos: {
      reviews: {
        findReviewById: async (id) => (id === review.id ? { ...review } : undefined),
        findReviewByIdForUpdate: async (id) => (id === review.id ? { ...review } : undefined),
        updateReview: async (_id, patch) => {
          reviewUpdates.push(patch);
          if (patch.rubricId !== undefined) review.rubricId = patch.rubricId;
          if (patch.rubricOwned !== undefined) review.rubricOwned = patch.rubricOwned;
          if (patch.rubricConfirmation !== undefined) {
            review.rubricConfirmedBy = patch.rubricConfirmation?.confirmedBy ?? null;
            review.rubricConfirmedAt = patch.rubricConfirmation ? new Date().toISOString() : null;
          }
          if (patch.rubricLock !== undefined) {
            review.rubricLockUserId = patch.rubricLock?.userId ?? null;
            review.rubricLockExpiresAt = patch.rubricLock?.expiresAt ?? null;
          }
        },
      },
      rubrics: {
        findRubricById: async (id) => rubrics.get(id),
        updateRubricContent: async (id, patch) => {
          rubrics.set(id, { ...rubrics.get(id)!, ...patch });
        },
        createRubricVersion: async (input) => {
          const versions = [...rubrics.values()].filter((r) => r.code === input.code);
          const version = Math.max(...versions.map((r) => r.version)) + 1;
          rubrics.set(input.id, { ...makeRubric(), ...input, version, completedAt: null });
          return version;
        },
      },
      users: { findUserById: async (id) => users.get(id) },
      activities: { listActivitiesByReview: async () => [{ id: 'act-1' } as never] },
      executions: {
        upsertReviewSpec: async (spec) => {
          specs.push({ activityId: spec.activityId, rubricId: spec.rubricId ?? null });
        },
        listExecutionsByActivity: async () => [],
      },
    },
  });
  return { ctx, recorded, review, rubrics, reviewUpdates, specs };
}

describe('takeRubricEditLock', () => {
  test('无人持锁时取得锁，写一条审计，返回本人持锁的视图', async () => {
    const s = setup();
    const view = await takeRubricEditLock(s.ctx, { reviewId: 'rv-1' });
    expect(s.review.rubricLockUserId).toBe('pmo');
    expect(Date.parse(s.review.rubricLockExpiresAt!)).toBeGreaterThan(Date.now() + 25 * MINUTE);
    expect(s.recorded.audits.map((a) => a.action)).toEqual(['REVIEW_RUBRIC_LOCK_TAKEN']);
    expect(view.editLock.heldByMe).toBe(true);
    expect(view.confirmation.current).toBe(false);
  });

  test('本人再次打开只延后到期时间，不重复写审计', async () => {
    const s = setup({ review: { rubricLockUserId: 'pmo', rubricLockExpiresAt: inMinutes(5) } });
    await takeRubricEditLock(s.ctx, { reviewId: 'rv-1' });
    expect(Date.parse(s.review.rubricLockExpiresAt!)).toBeGreaterThan(Date.now() + 25 * MINUTE);
    expect(s.recorded.audits).toEqual([]);
  });

  test('他人持有未过期的锁：不报错、不写库，返回只读视图与持有人姓名', async () => {
    const s = setup({ review: { rubricLockUserId: 'pmo2', rubricLockExpiresAt: inMinutes(10) } });
    const view = await takeRubricEditLock(s.ctx, { reviewId: 'rv-1' });
    expect(s.reviewUpdates).toEqual([]);
    expect(s.recorded.audits).toEqual([]);
    expect(view.editLock.heldByMe).toBe(false);
    expect(view.editLock.holder).toEqual({ userId: 'pmo2', name: '另一位业务管理员' });
  });

  test('他人的锁已过期时可以接手，审计里记下原持有人', async () => {
    const s = setup({ review: { rubricLockUserId: 'pmo2', rubricLockExpiresAt: inMinutes(-1) } });
    await takeRubricEditLock(s.ctx, { reviewId: 'rv-1' });
    expect(s.review.rubricLockUserId).toBe('pmo');
    expect(s.recorded.audits[0].diffSnapshot).toEqual({ previousHolderId: 'pmo2' });
  });

  test('评审已开评：409 REVIEW_RUBRIC_LOCKED；专家不能取锁：FORBIDDEN_ROLE', async () => {
    const started = setup({ review: { status: 'IN_PROGRESS' } });
    await expectDomainError(
      takeRubricEditLock(started.ctx, { reviewId: 'rv-1' }),
      'REVIEW_RUBRIC_LOCKED',
    );
    expect(started.reviewUpdates).toEqual([]);

    const expert = setup({ actor: EXPERT });
    await expectDomainError(takeRubricEditLock(expert.ctx, { reviewId: 'rv-1' }), 'FORBIDDEN_ROLE');
    expect(expert.recorded.transactions).toBe(0);
  });
});

describe('releaseRubricEditLock', () => {
  test('只有持锁人本人能释放，其他人调用什么也不做', async () => {
    const other = setup({
      actor: PMO2,
      review: { rubricLockUserId: 'pmo', rubricLockExpiresAt: inMinutes(10) },
    });
    await releaseRubricEditLock(other.ctx, { reviewId: 'rv-1' });
    expect(other.reviewUpdates).toEqual([]);

    const holder = setup({
      review: { rubricLockUserId: 'pmo', rubricLockExpiresAt: inMinutes(10) },
    });
    await releaseRubricEditLock(holder.ctx, { reviewId: 'rv-1' });
    expect(holder.reviewUpdates).toEqual([{ rubricLock: null }]);
    expect(holder.review.rubricLockUserId).toBeNull();
  });
});

describe('confirmReviewRubric', () => {
  test('没有持锁：409 RUBRIC_EDIT_LOCK_REQUIRED，不写确认', async () => {
    const s = setup();
    await expectDomainError(
      confirmReviewRubric(s.ctx, { reviewId: 'rv-1' }),
      'RUBRIC_EDIT_LOCK_REQUIRED',
    );
    expect(s.reviewUpdates).toEqual([]);
    expect(s.recorded.audits).toEqual([]);
  });

  test('公式有错误：422 RUBRIC_FORMULA_INVALID，不写确认', async () => {
    expect(listFormulaErrors(brokenSchema)).toHaveLength(1);
    const s = setup({
      review: { rubricLockUserId: 'pmo', rubricLockExpiresAt: inMinutes(10) },
      rubric: { schemaJson: brokenSchema },
    });
    const err = await expectDomainError(
      confirmReviewRubric(s.ctx, { reviewId: 'rv-1' }),
      'RUBRIC_FORMULA_INVALID',
    );
    expect(err.httpStatus).toBe(422);
    expect(s.reviewUpdates).toEqual([]);
  });

  test('持锁且公式无误：记下确认人、延后锁、写审计，视图显示已确认', async () => {
    const s = setup({ review: { rubricLockUserId: 'pmo', rubricLockExpiresAt: inMinutes(1) } });
    const view = await confirmReviewRubric(s.ctx, { reviewId: 'rv-1' });
    expect(s.review.rubricConfirmedBy).toBe('pmo');
    expect(Date.parse(s.review.rubricLockExpiresAt!)).toBeGreaterThan(Date.now() + 25 * MINUTE);
    expect(s.recorded.audits.map((a) => [a.action, a.diffSnapshot])).toEqual([
      ['REVIEW_RUBRIC_CONFIRMED', { rubricId: 'rb-1', code: 'RB-INIT', version: 1 }],
    ]);
    expect(view.confirmation.current).toBe(true);
  });
});

describe('updateReviewRubric', () => {
  const held = { rubricLockUserId: 'pmo', rubricLockExpiresAt: inMinutes(10) };

  test('所选是已完成版本：复制为同一编码的下一个版本，评审改用它并清除确认，评审项同步', async () => {
    const s = setup({
      review: { ...held, rubricConfirmedBy: 'pmo', rubricConfirmedAt: '2026-12-01T00:00:00.000Z' },
    });
    const result = await updateReviewRubric(s.ctx, {
      reviewId: 'rv-1',
      body: { schemaJson: brokenSchema } as never,
    });
    expect(result.rubricId).not.toBe('rb-1');
    expect(result.version).toBe(2);
    expect(result.formulaErrors).toHaveLength(1); // 保存允许有错误的公式
    const copy = s.rubrics.get(result.rubricId)!;
    expect(copy).toMatchObject({ code: 'RB-INIT', sourceType: 'CLONE', completedAt: null });
    expect(copy.sourceMetaJson).toEqual({
      copiedFromId: 'rb-1',
      copiedFromVersion: 1,
      reviewId: 'rv-1',
    });
    expect(s.rubrics.get('rb-1')!.schemaJson).toEqual(schema); // 原版本不动
    expect(s.review).toMatchObject({
      rubricId: result.rubricId,
      rubricOwned: true,
      rubricConfirmedBy: null,
    });
    expect(s.specs).toEqual([{ activityId: 'act-1', rubricId: result.rubricId }]);
    expect(s.recorded.audits[0].diffSnapshot.copiedFrom).toEqual({ id: 'rb-1', version: 1 });
  });

  test('所选是本评审自己的编辑中版本：原地修改，不再复制', async () => {
    const s = setup({ review: { ...held, rubricOwned: true }, rubric: { completedAt: null } });
    const result = await updateReviewRubric(s.ctx, {
      reviewId: 'rv-1',
      body: { schemaJson: schema, name: '  新名字  ' } as never,
    });
    expect(result.rubricId).toBe('rb-1');
    expect(s.rubrics.size).toBe(1);
    expect(s.rubrics.get('rb-1')!.name).toBe('新名字');
    expect(s.recorded.audits[0].diffSnapshot.copiedFrom).toBeNull();
  });

  test('锁已过期：拒绝修改，评分模型与评审都不变', async () => {
    const s = setup({ review: { rubricLockUserId: 'pmo', rubricLockExpiresAt: inMinutes(-1) } });
    await expectDomainError(
      updateReviewRubric(s.ctx, { reviewId: 'rv-1', body: { schemaJson: schema } as never }),
      'RUBRIC_EDIT_LOCK_REQUIRED',
    );
    expect(s.rubrics.size).toBe(1);
    expect(s.reviewUpdates).toEqual([]);
  });
});
