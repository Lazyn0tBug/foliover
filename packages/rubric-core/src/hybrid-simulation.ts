/**
 * 评分模型试算：为客观项挑样例个数，按默认样例（如全部高分、全部低分）或页面给的样例，
 * 走一遍与正式出分相同的判定（evaluateExecutionVerdict）；确认评分模型时用同一组样例逐项检查客观项公式（checkObjectiveSamples）。
 */
import type {
  ExpertScoreDTO,
  FormulaIssueDTO,
  HybridRubricItemDTO,
  HybridRubricSchemaDTO,
  HybridSimulationCaseInput,
  HybridSimulationCaseResult,
  ItemScoreDTO,
  ObjectiveItemResultDTO,
  ObjectiveValueDTO,
  StoredObjectiveValueDTO,
} from './hybrid-types.ts';
import { itemSource, itemType } from './hybrid-types.ts';
import {
  computeObjectiveValue,
  evaluateExecutionVerdict,
  evaluateObjectiveItem,
} from './hybrid-verdict.ts';
import { EPSILON } from './tolerance.ts';

const TARGET_CANDIDATES = [1, 2, 3, 4, 5, 6, 8, 10, 20, 100];

const RATIO_CANDIDATES = [0, 0.25, 0.5, 0.6, 0.75, 0.8, 0.9, 1, 1.2, 1.5, 2];

/** 为客观项找一组样例个数：want='high' 尽量高分/通过，'low' 尽量低分/不通过（不用「/」） */
function sampleObjectiveCounts(
  item: HybridRubricItemDTO,
  want: 'high' | 'low',
): { target: number; actual: number } | null {
  const kind = item.scoring.method === 'OBJECTIVE' ? item.scoring.kind : 'SCORE';
  let best: { target: number; actual: number; rank: number } | null = null;
  for (const target of TARGET_CANDIDATES) {
    for (const ratio of RATIO_CANDIDATES) {
      const actual = Math.round(target * ratio);
      let res: ObjectiveItemResultDTO;
      try {
        res = evaluateObjectiveItem(item, { target, actual });
      } catch {
        continue;
      }
      const value = kind === 'SCORE' ? (res.score ?? 0) : res.passed ? 1 : 0;
      const rank = want === 'high' ? value : -value;
      if (!best || rank > best.rank + EPSILON) best = { target, actual, rank };
    }
  }
  return best ? { target: best.target, actual: best.actual } : null;
}

function buildExpertScore(schema: HybridRubricSchemaDTO, factor: number): ExpertScoreDTO {
  const items: ItemScoreDTO[] = [];
  for (const dim of schema.dimensions) {
    for (const item of dim.items) {
      const s = item.scoring;
      if (s.method === 'EXPERT_SCORE') {
        const raw = s.maxScore * factor;
        const stepped = Math.min(
          s.maxScore,
          Math.max(0, Math.round(raw / schema.scoreStep) * schema.scoreStep),
        );
        items.push({
          itemId: item.itemId,
          score: stepped,
          comment: factor < 0.8 ? '有待改进' : '',
        });
      } else if (s.method === 'EXPERT_PASS') {
        items.push({ itemId: item.itemId, passed: true, comment: '' });
      } else if (s.method === 'EXPERT_COMMENT') {
        items.push({ itemId: item.itemId, comment: '整体方案可行，按规范推进。' });
      }
    }
  }
  return { items, overallComment: '试算样例。' };
}

function buildObjectiveValues(
  schema: HybridRubricSchemaDTO,
  want: 'high' | 'low',
): ObjectiveValueDTO[] {
  const out: ObjectiveValueDTO[] = [];
  for (const dim of schema.dimensions) {
    for (const item of dim.items) {
      if (itemSource(item) !== 'OBJECTIVE') continue;
      const counts = sampleObjectiveCounts(item, want);
      if (counts) out.push({ itemId: item.itemId, ...counts });
    }
  }
  return out;
}

function storeAll(
  schema: HybridRubricSchemaDTO,
  values: ObjectiveValueDTO[],
): StoredObjectiveValueDTO[] {
  const byId = new Map(schema.dimensions.flatMap((d) => d.items).map((i) => [i.itemId, i]));
  return values.flatMap((v) => {
    const item = byId.get(v.itemId);
    if (!item || itemSource(item) !== 'OBJECTIVE') return [];
    const stored = computeObjectiveValue(item, v);
    return stored ? [stored] : [];
  });
}

/**
 * 确认评分模型时用自动样例逐项求值。每个客观项用试算样例同一组应完成、已完成个数
 * （应完成 1~100，完成率 0%~200%）代入公式，出现除以零、结果类型不对或计分结果超出 0~满分即报错，
 * 每项只报第一组出错的样例。公式本身的语法错误由 listFormulaErrors 报，这里跳过这类项。
 */
export function checkObjectiveSamples(
  schema: HybridRubricSchemaDTO,
  skipItemIds: ReadonlySet<string> = new Set(),
): FormulaIssueDTO[] {
  const issues: FormulaIssueDTO[] = [];
  for (const dim of schema.dimensions) {
    for (const item of dim.items) {
      if (item.scoring.method !== 'OBJECTIVE' || skipItemIds.has(item.itemId)) continue;
      let issue: FormulaIssueDTO | null = null;
      for (const target of TARGET_CANDIDATES) {
        for (const ratio of RATIO_CANDIDATES) {
          const actual = Math.round(target * ratio);
          try {
            evaluateObjectiveItem(item, { target, actual });
          } catch (e) {
            const why = e instanceof Error ? e.message : String(e);
            issue = {
              itemId: item.itemId,
              title: item.title,
              message: `样例“应完成 ${target}、已完成 ${actual}”求值出错：${why}`,
            };
            break;
          }
        }
        if (issue) break;
      }
      if (issue) issues.push(issue);
    }
  }
  return issues;
}

/** 评分模型工坊试算：未给样例时自动构造典型样例 */
export function simulateRubricVerdict(
  schema: HybridRubricSchemaDTO,
  sampleCases?: HybridSimulationCaseInput[],
): HybridSimulationCaseResult[] {
  const cases =
    sampleCases && sampleCases.length > 0 ? sampleCases : buildDefaultSimulationCases(schema);
  return cases.map((c, idx) => ({
    label: c.label ?? `试算样例 ${idx + 1}`,
    depth: c.depth ?? 1,
    verdict: evaluateExecutionVerdict({
      schema,
      retryPolicy: schema.defaultRetryPolicy,
      depth: c.depth ?? 1,
      activeAttemptCap: c.activeAttemptCap,
      expertScores: c.expertScores,
      objectiveValues: storeAll(schema, c.objectiveValues ?? []),
    }),
  }));
}

function buildDefaultSimulationCases(schema: HybridRubricSchemaDTO): HybridSimulationCaseInput[] {
  const all = schema.dimensions.flatMap((d) => d.items);
  const hasScore = all.some((i) => itemType(i) === 'SCORE');
  const high = buildObjectiveValues(schema, 'high');
  const cases: HybridSimulationCaseInput[] = [
    {
      label: '全部满分且通过',
      depth: 1,
      expertScores: [buildExpertScore(schema, 1), buildExpertScore(schema, 1)],
      objectiveValues: high,
    },
  ];

  const passItem = all.find((i) => itemType(i) === 'PASS_FAIL');
  if (passItem) {
    const e1 = buildExpertScore(schema, 0.95);
    const e2 = buildExpertScore(schema, 0.9);
    let objectiveValues = high;
    if (passItem.scoring.method === 'EXPERT_PASS') {
      for (const e of [e1, e2]) {
        const t = e.items.find((x) => x.itemId === passItem.itemId);
        if (t) {
          t.passed = false;
          t.comment = '存在关键不合规项';
        }
      }
    } else {
      const low = sampleObjectiveCounts(passItem, 'low');
      if (low) {
        objectiveValues = high.map((v) => (v.itemId === passItem.itemId ? { ...v, ...low } : v));
      }
    }
    cases.push({
      label: `通过项不通过（${passItem.title}）`,
      depth: 1,
      expertScores: [e1, e2],
      objectiveValues,
    });
  }

  if (hasScore) {
    const low = buildObjectiveValues(schema, 'low');
    cases.push({
      label: '总分不足',
      depth: 1,
      expertScores: [buildExpertScore(schema, 0.5), buildExpertScore(schema, 0.55)],
      objectiveValues: low,
    });
    if (all.some((i) => i.bonus)) {
      cases.push({
        label: '加分使总分超过满分',
        depth: 1,
        expertScores: [buildExpertScore(schema, 1)],
        objectiveValues: high,
      });
    }
    const policy = schema.defaultRetryPolicy;
    if (policy.allowRetry && policy.maxAttempts) {
      cases.push({
        label: `达到再评上限（第 ${policy.maxAttempts} 次）· 总分不足`,
        depth: policy.maxAttempts,
        expertScores: [buildExpertScore(schema, 0.5)],
        objectiveValues: low,
      });
    }
  }
  return cases;
}
