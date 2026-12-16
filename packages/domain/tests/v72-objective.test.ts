import { describe, expect, test } from 'bun:test';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import {
  DomainError,
  assertObjectiveDataComplete,
  buildObjectiveEntryView,
  findIncompleteObjectiveItemIds,
  objectiveProgress,
  planObjectiveSave,
  recomputeObjectiveRows,
  type ExecutionObjectiveValue,
  type ReviewExecution,
} from '../src/index.ts';

/**
 * v7.2 客观数据录入：两个个数（应完成 / 已完成）或「/」；保存时算出结果；
 * 开评前须录完；换评分模型时重算并清除不再适用的项。
 */
const rubric: HybridRubricSchemaDTO = {
  schemaVersion: '3.0',
  scoreStep: 0.5,
  requireOverallComment: false,
  verdictRule: { passScore: 10 },
  defaultRetryPolicy: { allowRetry: true, maxAttempts: 3 },
  dimensions: [
    {
      dimensionId: 'dim_out',
      title: '成果',
      items: [
        {
          itemId: 'patents',
          title: '专利',
          sopAnchor: 'patents',
          scoring: {
            method: 'OBJECTIVE',
            kind: 'SCORE',
            maxScore: 8,
            unit: '个',
            allowNotApplicable: true,
            formula: 'IF(完成率 >= 100, 8, IF(完成率 >= 60, 5, 0))',
            template: {
              kind: 'RATE_TIERS',
              params: {
                tiers: [
                  { minRate: 100, score: 8 },
                  { minRate: 60, score: 5 },
                ],
              },
            },
          },
        },
        {
          itemId: 'papers',
          title: '论文',
          sopAnchor: 'papers',
          scoring: {
            method: 'OBJECTIVE',
            kind: 'PASS_FAIL',
            unit: '篇',
            formula: '已完成 >= 应完成',
            template: { kind: 'COUNT_PASS', params: {} },
          },
        },
        {
          itemId: 'design',
          title: '方案',
          sopAnchor: 'design',
          scoring: { method: 'EXPERT_SCORE', maxScore: 20 },
        },
      ],
    },
  ],
};

function makeExec(overrides: Partial<ReviewExecution> = {}): ReviewExecution {
  return {
    id: 'exec_o',
    activityId: 'act_o',
    parentExecutionId: null,
    depth: 1,
    sequenceNo: 1,
    lifecycleStatus: 'PREPARING',
    outcome: null,
    isRevoked: false,
    rubricSnapshot: rubric,
    sopSnapshot: '',
    materialsSnapshot: [],
    createdBy: 'biz_1',
    createdAt: '2026-12-16T02:00:00Z',
    updatedAt: '2026-12-16T02:00:00Z',
    ...overrides,
  };
}

/** 把保存规划写成“库里的行”，模拟读回 */
function asStored(
  rows: ReturnType<typeof planObjectiveSave>['upserts'],
  name = '业务管理员',
): ExecutionObjectiveValue[] {
  return rows.map((r) => ({
    ...r,
    executionId: 'exec_o',
    enteredByName: name,
    enteredAt: r.enteredAt ?? '2026-12-16T03:00:00Z',
  }));
}

function validationDetails(fn: () => unknown): Array<{ itemId: string; message: string }> {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('VALIDATION_ERROR');
    return (err as DomainError).details as Array<{ itemId: string; message: string }>;
  }
  throw new Error('should have thrown');
}

describe('@foliover/domain v7.2 objective data entry', () => {
  test('save computes results, keeps half-filled rows without result, deletes empty rows', () => {
    const exec = makeExec();
    const plan = planObjectiveSave({
      execution: exec,
      actorId: 'biz_1',
      values: [
        { itemId: 'patents', target: 6, actual: 4, comment: '见知识产权台账' },
        { itemId: 'papers', target: 3, actual: null },
      ],
    });
    expect(plan.itemIds).toEqual(['patents', 'papers']);
    expect(plan.deleteItemIds).toEqual([]);
    const patents = plan.upserts.find((r) => r.itemId === 'patents')!;
    expect(patents.resultScore).toBe(5);
    expect(patents.resultPassed).toBeNull();
    expect(patents.enteredBy).toBe('biz_1');
    const papers = plan.upserts.find((r) => r.itemId === 'papers')!;
    expect(papers.target).toBe(3);
    expect(papers.actual).toBeNull();
    expect(papers.resultScore).toBeNull();
    expect(papers.resultPassed).toBeNull();

    const stored = asStored(plan.upserts);
    expect(findIncompleteObjectiveItemIds(rubric, stored)).toEqual(['papers']);
    expect(objectiveProgress(rubric, stored)).toEqual({ total: 2, entered: 1 });

    // 两个个数都空、未填「/」且没有说明：删除该项
    const cleared = planObjectiveSave({
      execution: exec,
      actorId: 'biz_1',
      values: [{ itemId: 'papers', target: null, actual: null, comment: '' }],
    });
    expect(cleared.upserts).toEqual([]);
    expect(cleared.deleteItemIds).toEqual(['papers']);
  });

  test('「/」: score item gets notApplicableScore (default maxScore), only where allowed', () => {
    const exec = makeExec();
    const plan = planObjectiveSave({
      execution: exec,
      actorId: 'biz_1',
      values: [
        { itemId: 'patents', notApplicable: true },
        { itemId: 'papers', target: 2, actual: 3 },
      ],
    });
    const patents = plan.upserts.find((r) => r.itemId === 'patents')!;
    expect(patents.notApplicable).toBe(true);
    expect(patents.target).toBeNull();
    expect(patents.resultScore).toBe(8);
    expect(plan.upserts.find((r) => r.itemId === 'papers')!.resultPassed).toBe(true);

    const details = validationDetails(() =>
      planObjectiveSave({
        execution: exec,
        actorId: 'biz_1',
        values: [
          { itemId: 'papers', notApplicable: true },
          { itemId: 'patents', notApplicable: true, target: 1 },
        ],
      }),
    );
    expect(details.map((d) => d.itemId)).toEqual(['papers', 'patents']);
  });

  test('save rejects the whole batch with per-item details', () => {
    const exec = makeExec();
    const details = validationDetails(() =>
      planObjectiveSave({
        execution: exec,
        actorId: 'biz_1',
        values: [
          { itemId: 'patents', target: 0, actual: 1 },
          { itemId: 'papers', target: 2.5, actual: 1 },
          { itemId: 'design', target: 1, actual: 1 },
          { itemId: 'nope', target: 1, actual: 1 },
        ],
      }),
    );
    expect(details.map((d) => d.itemId)).toEqual(['patents', 'papers', 'design', 'nope']);
    expect(details[0]!.message).toContain('1 ~ 1000000');

    // 重复提交同一项
    const dup = validationDetails(() =>
      planObjectiveSave({
        execution: exec,
        actorId: 'biz_1',
        values: [
          { itemId: 'papers', target: 1, actual: 1 },
          { itemId: 'papers', target: 1, actual: 0 },
        ],
      }),
    );
    expect(dup).toHaveLength(1);
  });

  test('only PREPARING, non-revoked executions accept objective data', () => {
    for (const exec of [
      makeExec({ lifecycleStatus: 'SCORING' }),
      makeExec({ lifecycleStatus: 'COMPLETED', outcome: 'PASSED' }),
      makeExec({ isRevoked: true }),
    ]) {
      try {
        planObjectiveSave({
          execution: exec,
          actorId: 'biz_1',
          values: [{ itemId: 'papers', target: 1, actual: 1 }],
        });
        throw new Error('should have thrown');
      } catch (err) {
        expect((err as DomainError).code).toBe('INVALID_STATE_TRANSITION');
      }
    }
  });

  test('start check: incomplete data → 422 with missingItemIds', () => {
    const exec = makeExec();
    const stored = asStored(
      planObjectiveSave({
        execution: exec,
        actorId: 'biz_1',
        values: [{ itemId: 'patents', target: 6, actual: 6 }],
      }).upserts,
    );
    try {
      assertObjectiveDataComplete(rubric, stored);
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as DomainError).code).toBe('OBJECTIVE_DATA_INCOMPLETE');
      expect((err as DomainError).httpStatus).toBe(422);
      expect((err as DomainError).details).toEqual({ missingItemIds: ['papers'] });
    }
  });

  test('recompute against a new snapshot keeps entry metadata and clears items that no longer fit', () => {
    const exec = makeExec();
    const stored = asStored(
      planObjectiveSave({
        execution: exec,
        actorId: 'biz_1',
        values: [
          { itemId: 'patents', notApplicable: true },
          { itemId: 'papers', target: 4, actual: 3 },
        ],
      }).upserts,
    );
    // 新快照：专利不再允许「/」；论文改为完成率达标 70%
    const next: HybridRubricSchemaDTO = structuredClone(rubric);
    const items = next.dimensions[0]!.items;
    items[0]!.scoring = { ...items[0]!.scoring, allowNotApplicable: undefined } as never;
    items[1]!.scoring = {
      method: 'OBJECTIVE',
      kind: 'PASS_FAIL',
      formula: '完成率 >= 70',
      template: { kind: 'RATE_PASS', params: { minRate: 70 } },
    };
    const { kept, clearedItemIds } = recomputeObjectiveRows(next, stored);
    expect(clearedItemIds).toEqual(['patents']);
    expect(kept).toHaveLength(1);
    expect(kept[0]!.itemId).toBe('papers');
    expect(kept[0]!.resultPassed).toBe(true);
    expect(kept[0]!.enteredBy).toBe('biz_1');
    expect(kept[0]!.enteredAt).toBe('2026-12-16T03:00:00Z');
  });

  test('entry view lists objective items in rubric order with defaults filled in', () => {
    const exec = makeExec();
    const stored = asStored(
      planObjectiveSave({
        execution: exec,
        actorId: 'biz_1',
        values: [{ itemId: 'papers', target: 2, actual: 1, comment: '待刊 1 篇' }],
      }).upserts,
    );
    const view = buildObjectiveEntryView({ execution: exec, values: stored, editable: true });
    expect(view.items.map((i) => i.itemId)).toEqual(['patents', 'papers']);
    expect(view.items[0]!.notApplicableScore).toBe(8);
    expect(view.items[0]!.value).toBeUndefined();
    expect(view.items[1]!.value?.complete).toBe(true);
    expect(view.items[1]!.value?.result).toEqual({ passed: false });
    expect(view.items[1]!.value?.enteredBy).toEqual({ userId: 'biz_1', name: '业务管理员' });
    expect(view.progress).toEqual({ total: 2, entered: 1 });
    expect(view.editable).toBe(true);
  });
});
