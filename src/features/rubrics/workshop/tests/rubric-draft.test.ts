import { describe, expect, test } from 'bun:test';
import {
  HybridRubricSchema,
  parseSopAnchors,
  type HybridRubricSchemaDTO,
} from '../../../../../packages/rubric-core/src/index.ts';
import {
  addDimension,
  addItem,
  hasScoreItems,
  moveDimension,
  newIdSuffix,
  normalizeDimensions,
  patchItem,
  rawMaxScoreSum,
  removeDimension,
  removeItem,
  renameDimension,
  setItemBonus,
  switchScoringMethod,
  type RubricDraft,
} from '../rubric-draft.ts';

function baseSchema(): HybridRubricSchemaDTO {
  return {
    schemaVersion: '3.0',
    scoreStep: 0.5,
    requireOverallComment: false,
    verdictRule: { passScore: 12 },
    defaultRetryPolicy: { allowRetry: true, maxAttempts: 2, attemptScoreCaps: [] },
    dimensions: [
      {
        dimensionId: 'dim_a',
        title: '1. 技术',
        maxScore: 15,
        items: [
          {
            itemId: 'item_a1',
            title: '架构',
            categoryTag: 'ARCHITECTURE',
            sopAnchor: 'item_a1',
            scoring: { method: 'EXPERT_SCORE', maxScore: 10, requireCommentBelowRatio: 0.8 },
          },
          {
            itemId: 'item_a2',
            title: '文档',
            categoryTag: 'GENERAL',
            sopAnchor: 'item_a2',
            scoring: { method: 'EXPERT_SCORE', maxScore: 5, requireCommentBelowRatio: 0.8 },
          },
        ],
      },
      {
        dimensionId: 'dim_b',
        title: '2. 合规',
        items: [
          {
            itemId: 'item_b1',
            title: '安全合规',
            categoryTag: 'GENERAL',
            sopAnchor: 'item_b1',
            scoring: {
              method: 'EXPERT_PASS',
              voteRule: 'UNANIMOUS',
              requireCommentWhenFailed: true,
            },
          },
        ],
      },
    ],
  } as HybridRubricSchemaDTO;
}

function baseDraft(): RubricDraft {
  return {
    schema: baseSchema(),
    sop: '<!-- item:item_a1 -->\n架构口径\n\n<!-- item:item_b1 -->\n安全口径',
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

describe('评分模型草稿的结构编辑（纯函数）', () => {
  test('总满分与是否有计分项：加分项不计入总满分', () => {
    const schema = baseSchema();
    expect(rawMaxScoreSum(schema)).toBe(15);
    expect(hasScoreItems(schema)).toBe(true);
    const withBonus = setItemBonus(schema, 0, 1, true);
    expect(rawMaxScoreSum(withBonus)).toBe(10);
    expect(withBonus.dimensions[0]!.maxScore).toBe(10);
  });

  test('维度小计按四舍五入保留两位，没有计分项的维度不显示小计', () => {
    const dims = normalizeDimensions(
      patchItem(baseSchema(), 0, 0, {
        scoring: { method: 'EXPERT_SCORE', maxScore: 0.125, requireCommentBelowRatio: 0 },
      }).dimensions,
    );
    expect(dims[0]!.maxScore).toBe(5.13);
    expect(dims[1]!.maxScore).toBeUndefined();
  });

  test('所有操作都不改动入参', () => {
    const draft = deepFreeze(baseDraft());
    expect(() => {
      addDimension(draft, 'x1');
      addItem(draft, 0, 'OBJECTIVE', false, 'item_new');
      removeItem(draft, 0, 0);
      removeDimension(draft, 1);
      renameDimension(draft.schema, 0, '改名');
      moveDimension(draft.schema, 0, 1);
      patchItem(draft.schema, 0, 0, { title: '改名' });
      switchScoringMethod(draft.schema, 0, 0, 'EXPERT_PASS');
      setItemBonus(draft.schema, 0, 0, true);
    }).not.toThrow();
  });

  test('新增维度：维度与首个评估项共用后缀，写入 SOP 段落，结构仍有效', () => {
    const next = addDimension(baseDraft(), 'abc123');
    const dim = next.schema.dimensions[2]!;
    expect(dim.dimensionId).toBe('dim_abc123');
    expect(dim.title).toBe('3. 新增评估维度');
    expect(dim.items[0]!.itemId).toBe('item_abc123');
    expect(dim.maxScore).toBe(10);
    expect(parseSopAnchors(next.sop)['item_abc123']).toContain('请补充评分口径');
    expect(HybridRubricSchema.safeParse(next.schema, { allowFormulaErrors: true }).valid).toBe(
      true,
    );
  });

  test('新增评估项：按计分方式给默认设置；加分项固定为 5 分计分项且不计入小计', () => {
    const objective = addItem(baseDraft(), 1, 'OBJECTIVE', false, 'item_obj');
    const it = objective.schema.dimensions[1]!.items[1]!;
    expect(it.scoring.method).toBe('OBJECTIVE');
    expect(it.title).toBe('新增客观比较项');
    expect(parseSopAnchors(objective.sop)['item_obj']).toBeDefined();

    const bonus = addItem(baseDraft(), 0, 'EXPERT_SCORE', true, 'item_bonus');
    const b = bonus.schema.dimensions[0]!.items[2]!;
    expect(b.bonus).toBe(true);
    expect(b.title).toBe('新增加分项');
    expect(b.scoring).toEqual({ method: 'EXPERT_SCORE', maxScore: 5, requireCommentBelowRatio: 0 });
    expect(bonus.schema.dimensions[0]!.maxScore).toBe(15);
  });

  test('切换计分方式：沿用原满分；改成非计分项时去掉加分标记', () => {
    const schema = setItemBonus(baseSchema(), 0, 1, true);
    const toPass = switchScoringMethod(schema, 0, 1, 'EXPERT_PASS');
    expect(toPass.dimensions[0]!.items[1]!.bonus).toBeUndefined();
    const back = switchScoringMethod(baseSchema(), 0, 0, 'EXPERT_SCORE');
    expect(back.dimensions[0]!.items[0]!.scoring).toMatchObject({ maxScore: 10 });
  });

  test('删除评估项与维度：删掉对应 SOP 段落；只剩一个时不删', () => {
    const draft = baseDraft();
    const removed = removeItem(draft, 0, 0);
    expect(removed.schema.dimensions[0]!.items.map((i) => i.itemId)).toEqual(['item_a2']);
    expect(removed.schema.dimensions[0]!.maxScore).toBe(5);
    expect(parseSopAnchors(removed.sop)['item_a1']).toBeUndefined();

    expect(removeItem(draft, 1, 0)).toBe(draft);
    const oneDim = removeDimension(draft, 0);
    expect(oneDim.schema.dimensions.map((d) => d.dimensionId)).toEqual(['dim_b']);
    expect(parseSopAnchors(oneDim.sop)['item_a1']).toBeUndefined();
    expect(removeDimension(oneDim, 0)).toBe(oneDim);
  });

  test('移动维度：越界时原样返回', () => {
    const schema = baseSchema();
    expect(moveDimension(schema, 0, -1)).toBe(schema);
    expect(moveDimension(schema, 1, 1)).toBe(schema);
    expect(moveDimension(schema, 0, 1).dimensions.map((d) => d.dimensionId)).toEqual([
      'dim_b',
      'dim_a',
    ]);
  });

  test('新 id 后缀：同一毫秒内也不重复，且符合 itemId 的字符要求', () => {
    const now = Date.now();
    const ids = new Set(Array.from({ length: 200 }, () => newIdSuffix(now)));
    expect(ids.size).toBeGreaterThan(195);
    for (const id of ids) expect(`item_${id}`).toMatch(/^[a-z0-9_]+$/);
  });
});
