import {
  ACTUAL_VAR,
  FormulaError,
  MAX_SCORE_VAR,
  RATE_VAR,
  TARGET_VAR,
  evaluateFormula,
  parseFormula,
  type FormulaValue,
} from './formula.ts';
import type {
  ExecutionOutcome,
  ExpertScoreDTO,
  FormulaIssueDTO,
  HybridRubricItemDTO,
  HybridRubricSchemaDTO,
  HybridSimulationCaseInput,
  HybridSimulationCaseResult,
  ItemScoreDTO,
  ObjectiveItemResultDTO,
  ObjectiveValueDTO,
  OverallItemScoreDTO,
  OverallScoreDTO,
  RetryPolicyDTO,
  StoredObjectiveValueDTO,
} from './hybrid-types.ts';
import { itemMaxScore, itemSource, itemType, objectiveNotApplicableScore } from './hybrid-types.ts';
import { roundHalfUp2 } from './numeric.ts';

const EPSILON = 1e-6;
/** 个数上限 */
export const MAX_OBJECTIVE_COUNT = 1_000_000;
const MAX_OBJECTIVE_COMMENT = 1000;

/** 开评（或出分）时仍有客观项没有录完 */
export class ObjectiveDataIncompleteError extends Error {
  readonly missingItemIds: string[];
  constructor(missingItemIds: string[]) {
    super(`客观数据未录全：${missingItemIds.join('、')}`);
    this.name = 'ObjectiveDataIncompleteError';
    this.missingItemIds = missingItemIds;
  }
}

/** 录入不合法或公式无法计算 */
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

/** 一项是否已录完：填了「/」，或两个个数都有 */
export function isObjectiveValueComplete(
  v: Pick<ObjectiveValueDTO, 'notApplicable' | 'target' | 'actual'>,
): boolean {
  return v.notApplicable === true || (typeof v.target === 'number' && typeof v.actual === 'number');
}

/**
 * 按客观项的规则计算一次已录完的录入：填「/」时计分项得不适用时得分、通过项不参与；
 * 否则以应完成、已完成、完成率（= 已完成 / 应完成 × 100）代入公式求值并检查结果范围。
 * 录入保存、重算、带出与试算共用；不合法或无法计算抛 ObjectiveValueError。
 */
export function evaluateObjectiveItem(
  item: HybridRubricItemDTO,
  value: Pick<ObjectiveValueDTO, 'notApplicable' | 'target' | 'actual'>,
): ObjectiveItemResultDTO {
  const s = item.scoring;
  if (s.method !== 'OBJECTIVE') {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」不是客观项`);
  }
  const v = value ?? {};
  if (v.notApplicable === true) {
    if (!s.allowNotApplicable) {
      throw new ObjectiveValueError(item.itemId, `「${item.title}」不允许填「/」`);
    }
    if (s.kind === 'SCORE') {
      return { notApplicable: true, score: objectiveNotApplicableScore(item) ?? 0 };
    }
    return { notApplicable: true };
  }
  const target = v.target;
  const actual = v.actual;
  if (typeof target !== 'number' || typeof actual !== 'number') {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」需要填写应完成与已完成`);
  }
  const env = new Map<string, FormulaValue>([
    [TARGET_VAR, target],
    [ACTUAL_VAR, actual],
    [RATE_VAR, (actual / target) * 100],
  ]);
  if (s.kind === 'SCORE') env.set(MAX_SCORE_VAR, s.maxScore ?? 0);
  let result: FormulaValue;
  try {
    result = evaluateFormula(parseFormula(s.formula), env);
  } catch (e) {
    const why = e instanceof FormulaError ? e.message : String(e);
    throw new ObjectiveValueError(
      item.itemId,
      `「${item.title}」按公式无法计算（${why}），请业务管理员在评审里修正评分模型的公式`,
    );
  }
  if (s.kind === 'SCORE') {
    if (typeof result !== 'number') {
      throw new ObjectiveValueError(item.itemId, `「${item.title}」的公式没有算出分数`);
    }
    const max = s.maxScore ?? 0;
    if (result < -EPSILON || result > max + EPSILON) {
      throw new ObjectiveValueError(
        item.itemId,
        `「${item.title}」算出 ${roundHalfUp2(result)} 分，超出 0 ~ ${max}，请业务管理员在评审里修正评分模型的公式`,
      );
    }
    return { score: roundHalfUp2(Math.min(Math.max(result, 0), max)) };
  }
  if (typeof result !== 'boolean') {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」的公式没有算出是否通过`);
  }
  return { passed: result };
}

function countField(
  item: HybridRubricItemDTO,
  raw: unknown,
  label: string,
  min: number,
): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > MAX_OBJECTIVE_COUNT) {
    throw new ObjectiveValueError(
      item.itemId,
      `「${item.title}」的${label}必须是 ${min} ~ ${MAX_OBJECTIVE_COUNT} 的整数`,
    );
  }
  return raw;
}

/**
 * 规整并计算一次录入（保存、重算、带出、试算共用）：
 * - 校验个数为范围内的整数、「/」只用于可不适用的项且不同时给个数、说明不超长；
 * - 已录完时算出结果，半填的行照存但没有结果；
 * - 两个个数都空、未填「/」且没有说明时返回 null，表示删除这一项的录入。
 */
export function computeObjectiveValue(
  item: HybridRubricItemDTO,
  value: ObjectiveValueDTO,
): StoredObjectiveValueDTO | null {
  const s = item.scoring;
  if (s.method !== 'OBJECTIVE') {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」不是客观项`);
  }
  const comment = typeof value.comment === 'string' ? value.comment.trim() : '';
  if (value.comment !== undefined && value.comment !== null && typeof value.comment !== 'string') {
    throw new ObjectiveValueError(item.itemId, `「${item.title}」的说明必须是文字`);
  }
  if (comment.length > MAX_OBJECTIVE_COMMENT) {
    throw new ObjectiveValueError(
      item.itemId,
      `「${item.title}」的说明不能超过 ${MAX_OBJECTIVE_COMMENT} 字`,
    );
  }
  const notApplicable = value.notApplicable === true;
  const target = countField(item, value.target, '应完成', 1);
  const actual = countField(item, value.actual, '已完成', 0);
  if (notApplicable) {
    if (!s.allowNotApplicable) {
      throw new ObjectiveValueError(item.itemId, `「${item.title}」不允许填「/」`);
    }
    if (target !== null || actual !== null) {
      throw new ObjectiveValueError(item.itemId, `「${item.title}」填了「/」就不能再填个数`);
    }
  } else if (target === null && actual === null && !comment) {
    return null;
  }
  const out: StoredObjectiveValueDTO = {
    itemId: item.itemId,
    notApplicable,
    target,
    actual,
    comment,
  };
  if (isObjectiveValueComplete(out)) out.result = evaluateObjectiveItem(item, out);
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
    case 'OBJECTIVE': {
      const na = s.allowNotApplicable
        ? s.kind === 'SCORE'
          ? `；可不适用（按 ${objectiveNotApplicableScore(item)} 分计）`
          : '；可不适用（不参与判定）'
        : '';
      const unit = s.unit ? `（单位：${s.unit}）` : '';
      return s.kind === 'SCORE'
        ? `客观计分${unit}，满分 ${s.maxScore}${bonus}；公式：${s.formula}${na}`
        : `客观判定${unit}；公式：${s.formula}${na}`;
    }
  }
}

/**
 * 汇总出分：生成总体评分。
 * 1. 主观项：计分项按定点整数求多位专家的平均得主观得分；通过项全票或多数；意见项归集在专家评分里。
 * 2. 客观项：直接抄录入保存时已算出的结果，不重算；有项未录完即抛 ObjectiveDataIncompleteError
 *    （开评前已校验，这里是兜底）。填「/」的计分项得不适用时得分，通过项不参与判定。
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

  const objectiveById = new Map(
    objectiveValues.filter((v) => v.result !== undefined).map((v) => [v.itemId, v]),
  );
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
      const result = stored.result!;
      if (stored.comment) out.comment = stored.comment;
      if (result.notApplicable || stored.notApplicable) {
        out.notApplicable = true;
      } else if (typeof stored.target === 'number' && typeof stored.actual === 'number') {
        out.counts = { target: stored.target, actual: stored.actual };
      }
      if (type === 'SCORE') {
        const v = result.score;
        out.score = typeof v === 'number' && Number.isFinite(v) ? v : 0;
      } else if (!out.notApplicable) {
        out.passed = result.passed === true;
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
 * v7.4：确认评分模型时用自动样例逐项求值。每个客观项用试算样例同一组应完成、已完成个数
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
