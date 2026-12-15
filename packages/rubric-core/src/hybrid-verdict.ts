import {
  FormulaError,
  MAX_SCORE_VAR,
  evaluateFormula,
  parseFormula,
  type FormulaValue,
} from './formula.ts';
import type {
  ExecutionOutcome,
  ExpertScoreDTO,
  HybridRubricItemDTO,
  HybridRubricSchemaDTO,
  HybridSimulationCaseInput,
  HybridSimulationCaseResult,
  ItemScoreDTO,
  ObjectiveMethodDTO,
  ObjectiveResultDTO,
  ObjectiveValueDTO,
  OverallItemScoreDTO,
  OverallScoreDTO,
  RetryPolicyDTO,
  StoredObjectiveValueDTO,
} from './hybrid-types.ts';
import { itemMaxScore, itemSource, itemType } from './hybrid-types.ts';
import { roundHalfUp2 } from './numeric.ts';

const EPSILON = 1e-6;

/** 出分时仍有客观项没有录入 */
export class ObjectiveDataIncompleteError extends Error {
  readonly missingItemIds: string[];
  constructor(missingItemIds: string[]) {
    super(`客观数据未录全：${missingItemIds.join('、')}`);
    this.name = 'ObjectiveDataIncompleteError';
    this.missingItemIds = missingItemIds;
  }
}

/** 录入值不合法或公式无法计算 */
export class ObjectiveValueError extends Error {
  readonly itemId: string;
  constructor(itemId: string, message: string) {
    super(message);
    this.name = 'ObjectiveValueError';
    this.itemId = itemId;
  }
}

export function resolveAttemptScoreCap(retryPolicy: RetryPolicyDTO, depth: number): number | null {
  if (!retryPolicy.attemptScoreCaps || retryPolicy.attemptScoreCaps.length === 0) {
    return null;
  }
  const idx = Math.min(Math.max(depth - 1, 0), retryPolicy.attemptScoreCaps.length - 1);
  return retryPolicy.attemptScoreCaps[idx] ?? null;
}

/**
 * 按客观项的公式计算一次录入：校验录入值齐全且类型正确，求值并检查结果范围。
 * 录入保存与试算共用；计分结果超出 0~满分、除以零等抛 ObjectiveValueError。
 */
export function evaluateObjectiveItem(
  item: HybridRubricItemDTO,
  inputs: Record<string, unknown>,
): ObjectiveResultDTO {
  const s = item.scoring;
  if (s.method !== 'OBJECTIVE') {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」不是客观项`);
  }
  if (!inputs || typeof inputs !== 'object') {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」缺少录入值`);
  }
  const env = new Map<string, FormulaValue>();
  for (const def of s.inputs) {
    const v = (inputs as Record<string, unknown>)[def.name];
    const label = def.label ?? def.name;
    if (def.type === 'NUMBER') {
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        throw new ObjectiveValueError(item.itemId, `「${item.title}」的「${label}」需要填写数字`);
      }
    } else if (typeof v !== 'boolean') {
      throw new ObjectiveValueError(item.itemId, `「${item.title}」的「${label}」需要选择是或否`);
    }
    env.set(def.name, v);
  }
  const extra = Object.keys(inputs).filter((k) => !s.inputs.some((d) => d.name === k));
  if (extra.length > 0) {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」没有录入值：${extra.join('、')}`);
  }
  if (s.kind === 'SCORE') env.set(MAX_SCORE_VAR, s.maxScore ?? 0);
  let value: FormulaValue;
  try {
    value = evaluateFormula(parseFormula(s.formula), env);
  } catch (e) {
    const why = e instanceof FormulaError ? e.message : String(e);
    throw new ObjectiveValueError(
      item.itemId,
      `「${item.title}」按公式无法计算（${why}），请联系评分体系维护人修正公式`,
    );
  }
  if (s.kind === 'SCORE') {
    if (typeof value !== 'number') {
      throw new ObjectiveValueError(item.itemId, `「${item.title}」的公式没有算出分数`);
    }
    const max = s.maxScore ?? 0;
    if (value < -EPSILON || value > max + EPSILON) {
      throw new ObjectiveValueError(
        item.itemId,
        `「${item.title}」算出 ${roundHalfUp2(value)} 分，超出 0 ~ ${max}，请联系评分体系维护人修正公式`,
      );
    }
    return { score: roundHalfUp2(Math.min(Math.max(value, 0), max)) };
  }
  if (typeof value !== 'boolean') {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」的公式没有算出是否通过`);
  }
  return { passed: value };
}

/** 把一次录入算好结果，供存库或试算（录入保存时调用） */
export function computeObjectiveValue(
  item: HybridRubricItemDTO,
  value: ObjectiveValueDTO,
): StoredObjectiveValueDTO {
  const result = evaluateObjectiveItem(item, value.inputs);
  const out: StoredObjectiveValueDTO = { itemId: item.itemId, inputs: value.inputs, result };
  if (typeof value.comment === 'string' && value.comment.trim()) out.comment = value.comment.trim();
  return out;
}

/** 规则说明：结果页与导出用，例如“专家打分，满分 20”“公式：MIN(覆盖率*0.1, 1)*满分” */
export function describeItemRule(item: HybridRubricItemDTO): string {
  const s = item.scoring;
  const bonus = item.bonus ? '（加分项）' : '';
  switch (s.method) {
    case 'EXPERT_SCORE':
      return `专家打分，满分 ${s.maxScore}${bonus}`;
    case 'EXPERT_PASS':
      return s.voteRule === 'UNANIMOUS'
        ? '专家判定，全票通过'
        : `专家判定，${s.majorityRatio ? `通过票达 ${Math.round(s.majorityRatio * 100)}%` : '过半'}通过`;
    case 'EXPERT_COMMENT':
      return '专家意见';
    case 'OBJECTIVE':
      return s.kind === 'SCORE'
        ? `客观计分，满分 ${s.maxScore}${bonus}；公式：${s.formula}`
        : `客观判定；公式：${s.formula}`;
  }
}

/**
 * 汇总出分：生成总体评分。
 * 1. 主观项：计分项按定点整数求多位专家的平均得主观得分；通过项全票或多数；意见项归集在专家评分里。
 * 2. 客观项：直接抄录入保存时已算出的结果，不重算；缺任何一项即抛 ObjectiveDataIncompleteError。
 * 3. 任一通过项不通过即不通过。
 * 4. 总分 = 全部计分项得分直接相加（含加分），按轮次上限截断后与及格线比较。
 * 5. 结合再评约定与深度给出结论。
 */
export function evaluateExecutionVerdict(params: {
  schema: HybridRubricSchemaDTO;
  retryPolicy: RetryPolicyDTO;
  depth: number;
  activeAttemptCap?: number | null;
  expertScores: ExpertScoreDTO[];
  objectiveValues?: StoredObjectiveValueDTO[];
}): OverallScoreDTO {
  const { schema, retryPolicy, depth, activeAttemptCap, expertScores } = params;
  const objectiveValues = params.objectiveValues ?? [];
  if (!Number.isInteger(depth) || depth < 1) {
    throw new Error(`执行节点深度 depth (${depth}) 必须为正整数`);
  }
  const allItems = schema.dimensions.flatMap((d) => d.items);
  if (allItems.some((i) => itemSource(i) === 'SUBJECTIVE') && expertScores.length === 0) {
    throw new Error('至少需要 1 份专家评分才能汇总出分');
  }

  const objectiveById = new Map(objectiveValues.map((v) => [v.itemId, v]));
  const missing = allItems
    .filter((i) => itemSource(i) === 'OBJECTIVE' && !objectiveById.has(i.itemId))
    .map((i) => i.itemId);
  if (missing.length > 0) throw new ObjectiveDataIncompleteError(missing);

  const expertMaps = expertScores.map((e) => new Map(e.items.map((i) => [i.itemId, i])));
  const n = expertScores.length;

  const items: OverallItemScoreDTO[] = [];
  const failedPassItemIds: string[] = [];
  let subjectiveCents = 0;
  let objectiveCents = 0;
  let bonusCents = 0;
  let maxCents = 0;
  let hasScore = false;

  for (const item of allItems) {
    const source = itemSource(item);
    const type = itemType(item);
    const out: OverallItemScoreDTO = { itemId: item.itemId, source, itemType: type, comment: '' };
    if (item.bonus) out.bonus = true;
    const max = itemMaxScore(item);
    if (max !== undefined) out.maxScore = max;

    if (source === 'SUBJECTIVE') {
      const s = item.scoring;
      if (s.method === 'EXPERT_SCORE') {
        let cents = 0;
        for (const m of expertMaps) {
          const v = m.get(item.itemId)?.score;
          cents += Math.round((typeof v === 'number' && Number.isFinite(v) ? v : 0) * 100);
        }
        out.score = roundHalfUp2(cents / 100 / n);
      } else if (s.method === 'EXPERT_PASS') {
        let passCount = 0;
        for (const m of expertMaps) if (m.get(item.itemId)?.passed === true) passCount += 1;
        const passed =
          s.voteRule === 'UNANIMOUS'
            ? passCount === n
            : passCount / n >= (s.majorityRatio ?? 0.5001) - 1e-9;
        out.passed = passed;
        out.votes = { passed: passCount, total: n };
      }
    } else {
      const stored = objectiveById.get(item.itemId)!;
      out.inputs = stored.inputs;
      if (stored.comment) out.comment = stored.comment;
      if (type === 'SCORE') {
        const v = stored.result?.score;
        out.score = typeof v === 'number' && Number.isFinite(v) ? v : 0;
      } else {
        out.passed = stored.result?.passed === true;
      }
    }

    if (type === 'SCORE') {
      hasScore = true;
      const cents = Math.round((out.score ?? 0) * 100);
      if (item.bonus) {
        bonusCents += cents;
      } else {
        maxCents += Math.round((max ?? 0) * 100);
        if (source === 'SUBJECTIVE') subjectiveCents += cents;
        else objectiveCents += cents;
      }
    } else if (type === 'PASS_FAIL' && out.passed === false) {
      failedPassItemIds.push(item.itemId);
    }
    items.push(out);
  }

  let totalScore: number | null = null;
  let finalScore: number | null = null;
  let scoreCap: number | null = null;
  let capped = false;
  let passScore: number | null = null;
  let scorePassed = true;
  if (hasScore) {
    totalScore = (subjectiveCents + objectiveCents + bonusCents) / 100;
    scoreCap =
      activeAttemptCap !== undefined
        ? activeAttemptCap
        : resolveAttemptScoreCap(retryPolicy, depth);
    capped = scoreCap !== null && totalScore > scoreCap + EPSILON;
    finalScore = capped && scoreCap !== null ? scoreCap : totalScore;
    passScore = schema.verdictRule.passScore ?? 0;
    scorePassed = finalScore + EPSILON >= passScore;
  }

  const passed = failedPassItemIds.length === 0 && scorePassed;
  const maxAttemptsReached =
    retryPolicy.maxAttempts !== null &&
    retryPolicy.maxAttempts !== undefined &&
    depth >= retryPolicy.maxAttempts;
  const outcome: ExecutionOutcome = passed
    ? 'PASSED'
    : !retryPolicy.allowRetry || maxAttemptsReached
      ? 'FAILED_FINAL'
      : 'FAILED_RETRYABLE';

  return {
    items,
    subjectiveScore: subjectiveCents / 100,
    objectiveScore: objectiveCents / 100,
    bonusScore: bonusCents / 100,
    totalScore,
    maxScoreSum: hasScore ? maxCents / 100 : null,
    scoreCap,
    finalScore,
    capped,
    passScore,
    failedPassItemIds,
    outcome,
    expertCount: n,
  };
}

// —— 试算 ——

const NUMBER_CANDIDATES = [0, 1, 2, 5, 10, 20, 50, 80, 90, 95, 99, 100, 200, 1000];

/** 为客观项找一组样例录入值：want='high' 尽量高分/通过，'low' 尽量低分/不通过 */
function sampleObjectiveInputs(
  item: HybridRubricItemDTO,
  want: 'high' | 'low',
): Record<string, number | boolean> | null {
  const s = item.scoring as ObjectiveMethodDTO;
  const nums = s.inputs.filter((i) => i.type === 'NUMBER');
  const bools = s.inputs.filter((i) => i.type === 'BOOLEAN');
  let best: { inputs: Record<string, number | boolean>; rank: number } | null = null;
  const numberSets: number[][] = nums.length === 0 ? [[]] : [];
  if (nums.length > 0) {
    for (const v of NUMBER_CANDIDATES) numberSets.push(nums.map(() => v));
    // 第一个录入值变化、其余取 100（常见的“实际/目标”）
    for (const v of NUMBER_CANDIDATES) numberSets.push(nums.map((_, k) => (k === 0 ? v : 100)));
  }
  for (const ns of numberSets) {
    for (const b of bools.length === 0 ? [true] : [true, false]) {
      const inputs: Record<string, number | boolean> = {};
      nums.forEach((d, k) => (inputs[d.name] = ns[k]));
      bools.forEach((d) => (inputs[d.name] = b));
      let res: ObjectiveResultDTO;
      try {
        res = evaluateObjectiveItem(item, inputs);
      } catch {
        continue;
      }
      const value = s.kind === 'SCORE' ? (res.score ?? 0) : res.passed ? 1 : 0;
      const rank = want === 'high' ? value : -value;
      if (!best || rank > best.rank) best = { inputs, rank };
    }
  }
  return best?.inputs ?? null;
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
      const inputs = sampleObjectiveInputs(item, want);
      if (inputs) out.push({ itemId: item.itemId, inputs });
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
    return item && itemSource(item) === 'OBJECTIVE' ? [computeObjectiveValue(item, v)] : [];
  });
}

/** 评分体系工坊试算：未给样例时自动构造典型样例 */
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
      const low = sampleObjectiveInputs(passItem, 'low');
      if (low) {
        objectiveValues = high.map((v) =>
          v.itemId === passItem.itemId ? { ...v, inputs: low } : v,
        );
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
