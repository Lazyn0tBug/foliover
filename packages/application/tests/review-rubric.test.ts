import { describe, expect, test } from 'bun:test';
import {
  confirmReviewRubric,
  freezeReviewRubric,
  getReviewRubric,
  updateReviewRubric,
} from '../src/review-rubric.ts';
import { listFormulaErrors } from '../../domain/src/activities/review/rubric-model.ts';
import type {
  Review,
  RubricBaseline,
  RubricModel,
} from '../../domain/src/activities/review/types.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import { expectDomainError, fakeUseCaseContext, fakeUser } from './support/fake-context.ts';

// 评审基线的修改、确认与冻结：修订号比对、确认随修改失效、公式有错不能确认、
// 绑定本评审的评分模型在确认时同步初始基线、开评时冻结并解除绑定。
// 修订号比对本身由仓储实现（这里的内存仓储照端口约定模拟）；这里测用例怎样组合读取、写入与审计。

const PMO = fakeUser({ id: 'pmo', displayName: '业务管理员', platformRole: 'BIZ_ADMIN' });
const EXPERT = fakeUser({ id: 'expert', isExpert: true });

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
    derivedFromReviewId: null,
    materials: [],
    status: 'PLANNING',
    dispatchParams: null,
    createdBy: 'pmo',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  };
}

function makeBaseline(patch: Partial<RubricBaseline> = {}): RubricBaseline {
  return {
    id: 'bl-review',
    rubricId: 'rb-1',
    code: 'RB-INIT',
    name: '立项评分模型',
    kind: 'REVIEW',
    reviewId: 'rv-1',
    frozenAt: null,
    revision: 3,
    confirmedBy: null,
    confirmedAt: null,
    confirmedRevision: null,
    copiedFromBaselineId: 'bl-initial',
    sourceType: 'CLONE',
    sourceMetaJson: { copiedFromBaselineId: 'bl-initial', copiedFromKind: 'INITIAL' },
    schemaJson: schema,
    sopMarkdown: '# 评审说明',
    createdBy: 'pmo',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...patch,
  };
}

const initialBaseline = (patch: Partial<RubricBaseline> = {}) =>
  makeBaseline({
    id: 'bl-initial',
    kind: 'INITIAL',
    reviewId: null,
    revision: 1,
    copiedFromBaselineId: null,
    sourceType: 'MANUAL',
    sourceMetaJson: {},
    ...patch,
  });

function makeModel(patch: Partial<RubricModel> = {}): RubricModel {
  return {
    id: 'rb-1',
    code: 'RB-INIT',
    name: '立项评分模型',
    boundReviewId: null,
    createdBy: 'pmo',
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...patch,
  };
}

/**
 * 一个评审、它的评审基线与评分模型的初始基线的内存仓储。
 * updateBaselineContent / confirmBaseline 按端口约定比对修订号。
 */
function setup(
  options: {
    actor?: typeof PMO;
    review?: Partial<Review>;
    baseline?: Partial<RubricBaseline> | null;
    boundModel?: boolean;
  } = {},
) {
  const review = makeReview(options.review);
  const baselines = new Map<string, RubricBaseline>([['bl-initial', initialBaseline()]]);
  if (options.baseline !== null) {
    baselines.set('bl-review', makeBaseline(options.baseline ?? {}));
  }
  const model = makeModel(options.boundModel ? { boundReviewId: 'rv-1' } : {});
  const specs: Array<{ activityId: string; rubricBaselineId: string | null }> = [];
  const contentWrites: string[] = [];

  const reviewBaseline = () =>
    [...baselines.values()].find((b) => b.kind === 'REVIEW' && b.reviewId === review.id);

  const { ctx, recorded } = fakeUseCaseContext({
    actor: options.actor ?? PMO,
    repos: {
      reviews: {
        findReviewById: async (id) => (id === review.id ? { ...review } : undefined),
        findReviewByIdForUpdate: async (id) => (id === review.id ? { ...review } : undefined),
      },
      rubrics: {
        findReviewBaseline: async (id) => (id === review.id ? reviewBaseline() : undefined),
        findBaselineById: async (id) => baselines.get(id),
        findInitialBaseline: async (rubricId) =>
          [...baselines.values()].find((b) => b.kind === 'INITIAL' && b.rubricId === rubricId),
        findModelBoundToReview: async (id) =>
          model.boundReviewId === id ? { ...model } : undefined,
        updateBaselineContent: async (id, expected, patch) => {
          const current = baselines.get(id)!;
          if (current.frozenAt) throw new DomainError('REVIEW_RUBRIC_LOCKED', '已冻结');
          if (current.revision !== expected) {
            throw new DomainError('VERSION_CONFLICT', '修订号不符', 409);
          }
          contentWrites.push(id);
          baselines.set(id, { ...current, ...patch, revision: current.revision + 1 });
          return current.revision + 1;
        },
        confirmBaseline: async (id, revision, confirmedBy) => {
          const current = baselines.get(id)!;
          if (current.revision !== revision) {
            throw new DomainError('VERSION_CONFLICT', '修订号不符', 409);
          }
          baselines.set(id, {
            ...current,
            confirmedBy,
            confirmedAt: '2026-12-02T00:00:00.000Z',
            confirmedRevision: revision,
          });
        },
        freezeBaseline: async (id) => {
          const current = baselines.get(id)!;
          if (current.frozenAt) return false;
          baselines.set(id, { ...current, frozenAt: '2026-12-03T00:00:00.000Z' });
          return true;
        },
        unbindReview: async (id) => {
          if (model.boundReviewId !== id) return [];
          model.boundReviewId = null;
          return [model.id];
        },
      },
      activities: { listActivitiesByReview: async () => [{ id: 'act-1' } as never] },
      executions: {
        upsertReviewSpec: async (spec) => {
          specs.push({
            activityId: spec.activityId,
            rubricBaselineId: spec.rubricBaselineId ?? null,
          });
        },
        listExecutionsByActivity: async () => [],
      },
    },
  });
  return { ctx, recorded, review, baselines, model, specs, contentWrites };
}

describe('getReviewRubric', () => {
  test('筹备中：未锁定，带出评审基线与绑定的评分模型', async () => {
    const s = setup({ boundModel: true });
    const view = await getReviewRubric(s.ctx, { reviewId: 'rv-1' });
    expect(view.locked).toBe(false);
    expect(view.boundRubricId).toBe('rb-1');
    expect(view.baseline).toMatchObject({
      baselineId: 'bl-review',
      kind: 'REVIEW',
      revision: 3,
      frozen: false,
      copiedFromBaselineId: 'bl-initial',
    });
    expect(view.baseline!.confirmation.current).toBe(false);
  });

  test('已开评：锁定；还没有基线时 baseline 为 null', async () => {
    const started = setup({ review: { status: 'IN_PROGRESS' } });
    expect((await getReviewRubric(started.ctx, { reviewId: 'rv-1' })).locked).toBe(true);
    const none = setup({ baseline: null });
    expect((await getReviewRubric(none.ctx, { reviewId: 'rv-1' })).baseline).toBeNull();
  });
});

describe('updateReviewRubric', () => {
  test('修订号相符：修订号加一，允许有错误的公式，同步评审项规则并写审计', async () => {
    const s = setup({ baseline: { confirmedBy: 'pmo', confirmedRevision: 3 } });
    const result = await updateReviewRubric(s.ctx, {
      reviewId: 'rv-1',
      body: { revision: 3, schemaJson: brokenSchema } as never,
    });
    expect(result).toMatchObject({ baselineId: 'bl-review', revision: 4 });
    expect(result.formulaErrors).toHaveLength(1);
    const saved = s.baselines.get('bl-review')!;
    // 修改后确认自然失效（确认记的修订号是 3）
    expect(saved.confirmedRevision).toBe(3);
    expect(saved.revision).toBe(4);
    // 来源信息保留
    expect(saved.sourceType).toBe('CLONE');
    expect(saved.sopMarkdown).toBe('# 评审说明');
    // 初始基线不动
    expect(s.baselines.get('bl-initial')!.revision).toBe(1);
    expect(s.specs).toEqual([{ activityId: 'act-1', rubricBaselineId: 'bl-review' }]);
    expect(s.recorded.audits.map((a) => a.action)).toEqual(['RUBRIC_BASELINE_UPDATED']);
    expect(s.recorded.audits[0].diffSnapshot).toMatchObject({
      baselineId: 'bl-review',
      rubricId: 'rb-1',
      revision: 4,
      formulaErrorCount: 1,
    });
  });

  test('修订号过期：409 VERSION_CONFLICT，不写审计', async () => {
    const s = setup();
    const err = await expectDomainError(
      updateReviewRubric(s.ctx, {
        reviewId: 'rv-1',
        body: { revision: 2, schemaJson: schema } as never,
      }),
      'VERSION_CONFLICT',
    );
    expect(err.httpStatus).toBe(409);
    expect(s.contentWrites).toEqual([]);
    expect(s.recorded.audits).toEqual([]);
  });

  test('已开评：409 REVIEW_RUBRIC_LOCKED；专家：FORBIDDEN_ROLE；没有基线：VALIDATION_ERROR', async () => {
    const started = setup({ review: { status: 'IN_PROGRESS' } });
    await expectDomainError(
      updateReviewRubric(started.ctx, {
        reviewId: 'rv-1',
        body: { revision: 3, schemaJson: schema } as never,
      }),
      'REVIEW_RUBRIC_LOCKED',
    );
    expect(started.contentWrites).toEqual([]);

    const expert = setup({ actor: EXPERT });
    await expectDomainError(
      updateReviewRubric(expert.ctx, {
        reviewId: 'rv-1',
        body: { revision: 3, schemaJson: schema } as never,
      }),
      'FORBIDDEN_ROLE',
    );
    expect(expert.recorded.transactions).toBe(0);

    const none = setup({ baseline: null });
    await expectDomainError(
      updateReviewRubric(none.ctx, {
        reviewId: 'rv-1',
        body: { revision: 1, schemaJson: schema } as never,
      }),
      'VALIDATION_ERROR',
    );
  });
});

describe('confirmReviewRubric', () => {
  test('修订号过期：409 VERSION_CONFLICT，不写确认', async () => {
    const s = setup();
    await expectDomainError(
      confirmReviewRubric(s.ctx, { reviewId: 'rv-1', body: { revision: 2 } }),
      'VERSION_CONFLICT',
    );
    expect(s.baselines.get('bl-review')!.confirmedRevision).toBeNull();
    expect(s.recorded.audits).toEqual([]);
  });

  test('公式有错误：422 RUBRIC_FORMULA_INVALID，不写确认', async () => {
    expect(listFormulaErrors(brokenSchema)).toHaveLength(1);
    const s = setup({ baseline: { schemaJson: brokenSchema } });
    const err = await expectDomainError(
      confirmReviewRubric(s.ctx, { reviewId: 'rv-1', body: { revision: 3 } }),
      'RUBRIC_FORMULA_INVALID',
    );
    expect(err.httpStatus).toBe(422);
    expect(s.baselines.get('bl-review')!.confirmedRevision).toBeNull();
  });

  test('修订号相符且公式无误：记下确认人与修订号、写审计，视图显示已确认；可以多次确认', async () => {
    const s = setup();
    const view = await confirmReviewRubric(s.ctx, { reviewId: 'rv-1', body: { revision: 3 } });
    expect(s.baselines.get('bl-review')).toMatchObject({
      confirmedBy: 'pmo',
      confirmedRevision: 3,
    });
    expect(view.baseline!.confirmation).toMatchObject({ current: true, confirmedRevision: 3 });
    expect(s.recorded.audits.map((a) => [a.action, a.diffSnapshot])).toEqual([
      [
        'RUBRIC_BASELINE_CONFIRMED',
        { baselineId: 'bl-review', rubricId: 'rb-1', code: 'RB-INIT', revision: 3 },
      ],
    ]);

    await updateReviewRubric(s.ctx, {
      reviewId: 'rv-1',
      body: { revision: 3, schemaJson: schema } as never,
    });
    const again = await confirmReviewRubric(s.ctx, { reviewId: 'rv-1', body: { revision: 4 } });
    expect(again.baseline!.confirmation).toMatchObject({ current: true, confirmedRevision: 4 });
  });

  test('有评分模型绑定本评审：同一事务把内容同步到它的初始基线并记为已确认', async () => {
    const s = setup({
      boundModel: true,
      baseline: { schemaJson: schema, sopMarkdown: '# 新说明' },
    });
    await confirmReviewRubric(s.ctx, { reviewId: 'rv-1', body: { revision: 3 } });
    const initial = s.baselines.get('bl-initial')!;
    expect(initial).toMatchObject({
      revision: 2,
      confirmedRevision: 2,
      confirmedBy: 'pmo',
      sopMarkdown: '# 新说明',
      sourceType: 'MANUAL',
    });
    expect(s.recorded.audits[0].diffSnapshot).toMatchObject({
      syncedInitialBaselineId: 'bl-initial',
    });
  });

  test('已开评：409 REVIEW_RUBRIC_LOCKED', async () => {
    const s = setup({ review: { status: 'IN_PROGRESS' } });
    await expectDomainError(
      confirmReviewRubric(s.ctx, { reviewId: 'rv-1', body: { revision: 3 } }),
      'REVIEW_RUBRIC_LOCKED',
    );
  });
});

describe('freezeReviewRubric', () => {
  test('开评时冻结评审基线、解除绑定并写审计；已冻结的不再写审计', async () => {
    const s = setup({ boundModel: true });
    await s.ctx.repos.runInTx((tx) => freezeReviewRubric(tx, s.review, s.ctx));
    expect(s.baselines.get('bl-review')!.frozenAt).toBeTruthy();
    expect(s.model.boundReviewId).toBeNull();
    expect(s.recorded.audits.map((a) => [a.action, a.targetId, a.diffSnapshot])).toEqual([
      [
        'RUBRIC_BASELINE_FROZEN',
        'rv-1',
        {
          baselineId: 'bl-review',
          rubricId: 'rb-1',
          code: 'RB-INIT',
          revision: 3,
          unboundRubricIds: ['rb-1'],
        },
      ],
    ]);

    await s.ctx.repos.runInTx((tx) => freezeReviewRubric(tx, s.review, s.ctx));
    expect(s.recorded.audits).toHaveLength(1);
  });

  test('评审没有基线时什么也不做', async () => {
    const s = setup({ baseline: null });
    await s.ctx.repos.runInTx((tx) => freezeReviewRubric(tx, s.review, s.ctx));
    expect(s.recorded.audits).toEqual([]);
  });
});
