import type {
  DimensionAverageDTO,
  ItemAverageDTO,
  RoundResultDTO,
  ScoringRubricSchemaDTO,
  ScoringRuleDTO,
  ScoringSimulationCaseInput,
  ScoringSimulationCaseResult,
  SubmissionScoresDTO,
} from './types.ts';

/**
 * Half-up rounding to 2 decimal places using scaled integers to avoid IEEE-754 drift.
 */
export function roundHalfUp2(value: number): number {
  const scaled = Math.round((value + 1e-12) * 100);
  return scaled / 100;
}

export function resolveRoundScoreCap(rule: ScoringRuleDTO, roundNo: number): number {
  if (!Number.isInteger(roundNo) || roundNo < 1 || roundNo > rule.maxRounds) {
    throw new Error(`评审次数 ${roundNo} 超出允许上限 (1 ~ ${rule.maxRounds})`);
  }
  return rule.roundScoreCaps[roundNo - 1];
}

export function calculateSubmissionTotal(
  rubric: ScoringRubricSchemaDTO,
  scores: SubmissionScoresDTO,
): number {
  const scoreMap = new Map<string, number>();
  for (const dim of scores.dimensions) {
    for (const item of dim.items) {
      scoreMap.set(item.itemId, item.score);
    }
  }

  let totalCents = 0;
  for (const dim of rubric.dimensions) {
    for (const item of dim.items) {
      const score = scoreMap.get(item.itemId) ?? 0;
      totalCents += Math.round(score * 100);
    }
  }
  return totalCents / 100;
}

export function calculateRoundResult(
  humanTotals: number[],
  scoreCap: number,
  passScore: number,
): RoundResultDTO {
  if (humanTotals.length === 0) {
    throw new Error('至少需要 1 份有效人类专家评分才能出分');
  }

  let sumCents = 0;
  for (const t of humanTotals) {
    sumCents += Math.round(t * 100);
  }
  const avgRaw = sumCents / 100 / humanTotals.length;
  const avgScore = roundHalfUp2(avgRaw);
  const capped = avgScore > scoreCap;
  const finalScore = capped ? scoreCap : avgScore;
  const passed = finalScore >= passScore;

  return {
    avgScore,
    finalScore,
    scoreCap,
    capped,
    passScore,
    passed,
  };
}

export function simulateScoringRule(
  rule: ScoringRuleDTO,
  cases?: ScoringSimulationCaseInput[],
): ScoringSimulationCaseResult[] {
  const effectiveCases: ScoringSimulationCaseInput[] =
    cases && cases.length > 0 ? cases : buildDefaultSimulationCases(rule);

  return effectiveCases.map((c, idx) => {
    const scoreCap = resolveRoundScoreCap(rule, c.roundNo);
    const res = calculateRoundResult(c.totals, scoreCap, rule.passScore);
    const taskResult: 'PASSED' | 'FAILED' | 'TERMINATED' = res.passed
      ? 'PASSED'
      : c.roundNo >= rule.maxRounds
        ? 'TERMINATED'
        : 'FAILED';
    return {
      label: c.label ?? `试算样例 ${idx + 1}`,
      roundNo: c.roundNo,
      totals: c.totals,
      scoreCap,
      avgScore: res.avgScore,
      finalScore: res.finalScore,
      capped: res.capped,
      passScore: res.passScore,
      passed: res.passed,
      taskResult,
    };
  });
}

function buildDefaultSimulationCases(rule: ScoringRuleDTO): ScoringSimulationCaseInput[] {
  const cases: ScoringSimulationCaseInput[] = [];
  const cap1 = rule.roundScoreCaps[0] ?? 100;
  const highAbovePass = Math.min(100, Math.max(rule.passScore + 5, 90));
  const failBelowPass = Math.max(10, Math.round((rule.passScore - 7) * 10) / 10);

  // 1. Round 1 uncapped pass
  cases.push({
    label: '第 1 次评审 · 未触及封顶且合格',
    roundNo: 1,
    totals: [
      Math.min(cap1, highAbovePass - 2),
      Math.min(cap1, highAbovePass),
      Math.min(cap1, highAbovePass + 2),
    ],
  });

  // 2. Round 2 capped if round 2 cap < 100
  if (rule.maxRounds >= 2) {
    const cap2 = rule.roundScoreCaps[1];
    const aboveCap2 = Math.min(100, cap2 + 6);
    cases.push({
      label: cap2 < 100 ? `第 2 次评审 · 均分超 ${cap2} 被截断` : '第 2 次评审 · 高分合格',
      roundNo: 2,
      totals: [Math.max(0, aboveCap2 - 3), aboveCap2, Math.min(100, aboveCap2 + 3)],
    });
  }

  // 3. Exact passScore boundary
  cases.push({
    label: `第 1 次评审 · 刚好踩合格线 (${rule.passScore} 分)`,
    roundNo: 1,
    totals: [rule.passScore, rule.passScore],
  });

  // 4. Fail before maxRounds (if maxRounds > 1)
  if (rule.maxRounds > 1) {
    cases.push({
      label: '第 1 次评审 · 不合格（可重新提交）',
      roundNo: 1,
      totals: [failBelowPass - 2, failBelowPass, failBelowPass + 2],
    });
  }

  // 5. Final round fail -> TERMINATED
  cases.push({
    label: `第 ${rule.maxRounds} 次（末次）评审 · 不合格导致终止`,
    roundNo: rule.maxRounds,
    totals: [failBelowPass - 2, failBelowPass, failBelowPass + 2],
  });

  return cases;
}

export function calculateItemAverages(
  rubric: ScoringRubricSchemaDTO,
  submissions: SubmissionScoresDTO[],
): { itemAverages: ItemAverageDTO[]; dimensionAverages: DimensionAverageDTO[] } {
  if (submissions.length === 0) {
    return {
      itemAverages: rubric.dimensions.flatMap((d) =>
        d.items.map((it) => ({
          itemId: it.itemId,
          dimensionId: d.dimensionId,
          title: it.title,
          maxScore: it.maxScore,
          categoryTag: it.categoryTag,
          avgScore: 0,
        })),
      ),
      dimensionAverages: rubric.dimensions.map((d) => ({
        dimensionId: d.dimensionId,
        title: d.title,
        maxScore: d.maxScore,
        avgScore: 0,
      })),
    };
  }

  const itemMaps = submissions.map((s) => {
    const m = new Map<string, number>();
    for (const d of s.dimensions) {
      for (const it of d.items) {
        m.set(it.itemId, it.score);
      }
    }
    return m;
  });

  const itemAverages: ItemAverageDTO[] = [];
  const dimensionAverages: DimensionAverageDTO[] = [];

  for (const dim of rubric.dimensions) {
    let dimSumCents = 0;
    for (const item of dim.items) {
      let itemSumCents = 0;
      for (const m of itemMaps) {
        itemSumCents += Math.round((m.get(item.itemId) ?? 0) * 100);
      }
      dimSumCents += itemSumCents;
      itemAverages.push({
        itemId: item.itemId,
        dimensionId: dim.dimensionId,
        title: item.title,
        maxScore: item.maxScore,
        categoryTag: item.categoryTag,
        avgScore: roundHalfUp2(itemSumCents / 100 / submissions.length),
      });
    }
    dimensionAverages.push({
      dimensionId: dim.dimensionId,
      title: dim.title,
      maxScore: dim.maxScore,
      avgScore: roundHalfUp2(dimSumCents / 100 / submissions.length),
    });
  }

  return { itemAverages, dimensionAverages };
}
