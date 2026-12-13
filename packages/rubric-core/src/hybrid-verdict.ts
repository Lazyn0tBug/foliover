import type {
  ExecutionOutcome,
  HybridDimensionAverageDTO,
  HybridItemCommentSummaryDTO,
  HybridItemEvaluationDTO,
  HybridRubricItemDTO,
  HybridRubricSchemaDTO,
  HybridSimulationCaseInput,
  HybridSimulationCaseResult,
  HybridSubmissionInput,
  HybridVerdictResultDTO,
  RetryPolicyDTO,
  SubmissionItemResponseDTO,
  SubmissionResponsesDTO,
} from './hybrid-types.ts';
import { compareThresholdValue } from './hybrid-schema.ts';
import { roundHalfUp2 } from './calculator.ts';

function roundMetric4(value: number): number {
  return Math.round((value + 1e-12) * 10000) / 10000;
}

export function resolveAttemptScoreCap(retryPolicy: RetryPolicyDTO, depth: number): number | null {
  if (!retryPolicy.attemptScoreCaps || retryPolicy.attemptScoreCaps.length === 0) {
    return null;
  }
  const idx = Math.min(Math.max(depth - 1, 0), retryPolicy.attemptScoreCaps.length - 1);
  return retryPolicy.attemptScoreCaps[idx] ?? null;
}

export function calculateHybridSubmissionTotal(
  schema: HybridRubricSchemaDTO,
  responses: SubmissionResponsesDTO,
): { rawScoreSum: number | null; normalizedScore: number | null } {
  const responseMap = new Map<string, SubmissionItemResponseDTO>();
  for (const item of responses.items) {
    responseMap.set(item.itemId, item);
  }

  let hasScoreItem = false;
  let scoreCents = 0;
  let maxCents = 0;

  for (const dim of schema.dimensions) {
    for (const item of dim.items) {
      if (item.itemType !== 'SCORE') continue;
      hasScoreItem = true;
      maxCents += Math.round((item.maxScore ?? 0) * 100);
      const val = responseMap.get(item.itemId)?.scoreValue ?? 0;
      scoreCents += Math.round(val * 100);
    }
  }

  if (!hasScoreItem) {
    return { rawScoreSum: null, normalizedScore: null };
  }

  const rawScoreSum = scoreCents / 100;
  const rawMax = maxCents / 100;
  const { normalizeToTarget, totalTargetScore } = schema.verdictRule;
  if (normalizeToTarget && totalTargetScore && rawMax > 0) {
    const normalizedScore = roundHalfUp2((rawScoreSum * totalTargetScore) / rawMax);
    return { rawScoreSum, normalizedScore };
  }

  return { rawScoreSum, normalizedScore: rawScoreSum };
}

export function evaluateExecutionVerdict(params: {
  schema: HybridRubricSchemaDTO;
  retryPolicy: RetryPolicyDTO;
  depth: number;
  activeAttemptCap?: number | null;
  submissions: HybridSubmissionInput[];
}): HybridVerdictResultDTO {
  const { schema, retryPolicy, depth, activeAttemptCap, submissions } = params;
  if (submissions.length === 0) {
    throw new Error('至少需要 1 份有效人类专家填报才能执行汇总判定');
  }
  if (!Number.isInteger(depth) || depth < 1) {
    throw new Error(`执行节点深度 depth (${depth}) 必须为正整数`);
  }

  const responseMaps = submissions.map((sub) => {
    const m = new Map<string, SubmissionItemResponseDTO>();
    for (const entry of sub.responses.items) {
      m.set(entry.itemId, entry);
    }
    return { expertId: sub.expertId, map: m };
  });

  const allItems: HybridRubricItemDTO[] = schema.dimensions.flatMap((d) => d.items);
  const hasExplicitGate = allItems.some((it) => Boolean(it.isGate || it.isVeto));
  const isGateOnlyFallback = schema.verdictRule.evaluationMode === 'GATE_ONLY' && !hasExplicitGate;

  const itemEvaluations: HybridItemEvaluationDTO[] = [];
  const dimensionAverages: HybridDimensionAverageDTO[] = [];
  const failedGateItemIds: string[] = [];

  let hasScoreItems = false;
  let rawMaxScoreCents = 0;

  for (const dim of schema.dimensions) {
    let dimHasScore = false;
    let dimScoreCentsSum = 0;
    let dimMaxScoreCents = 0;

    for (const item of dim.items) {
      const effectiveGate = Boolean(
        item.isGate ||
        item.isVeto ||
        (isGateOnlyFallback && (item.itemType === 'PASS_FAIL' || item.itemType === 'THRESHOLD')),
      );
      const comments: HybridItemCommentSummaryDTO[] = [];

      if (item.itemType === 'SCORE') {
        hasScoreItems = true;
        dimHasScore = true;
        const itemMax = item.maxScore ?? 0;
        dimMaxScoreCents += Math.round(itemMax * 100);
        rawMaxScoreCents += Math.round(itemMax * 100);

        let itemCentsSum = 0;
        for (const sub of responseMaps) {
          const val = sub.map.get(item.itemId)?.scoreValue ?? 0;
          const comment = (sub.map.get(item.itemId)?.comment ?? '').trim();
          itemCentsSum += Math.round(val * 100);
          if (comment.length > 0) {
            comments.push({
              expertId: sub.expertId,
              valueSummary: `${val}/${itemMax}`,
              comment,
            });
          }
        }
        dimScoreCentsSum += itemCentsSum;
        const avgScore = roundHalfUp2(itemCentsSum / 100 / submissions.length);
        itemEvaluations.push({
          itemId: item.itemId,
          dimensionId: dim.dimensionId,
          title: item.title,
          itemType: 'SCORE',
          aggregationRule: item.aggregationRule,
          isGate: effectiveGate,
          isVeto: Boolean(item.isVeto),
          passed: null,
          avgScore,
          maxScore: itemMax,
          totalResponses: submissions.length,
          comments,
        });
      } else if (item.itemType === 'PASS_FAIL') {
        let passCount = 0;
        let failCount = 0;
        for (const sub of responseMaps) {
          const entry = sub.map.get(item.itemId);
          const ok = Boolean(entry?.passedValue);
          if (ok) passCount += 1;
          else failCount += 1;
          const comment = (entry?.comment ?? '').trim();
          if (comment.length > 0 || !ok) {
            comments.push({
              expertId: sub.expertId,
              valueSummary: ok ? '通过' : '不通过',
              comment,
            });
          }
        }

        const ratio = item.majorityThresholdRatio ?? 0.5001;
        const passed =
          item.aggregationRule === 'UNANIMOUS_PASS'
            ? failCount === 0
            : passCount / submissions.length >= ratio;

        if (effectiveGate && !passed) {
          failedGateItemIds.push(item.itemId);
        }

        itemEvaluations.push({
          itemId: item.itemId,
          dimensionId: dim.dimensionId,
          title: item.title,
          itemType: 'PASS_FAIL',
          aggregationRule: item.aggregationRule,
          isGate: effectiveGate,
          isVeto: Boolean(item.isVeto),
          passed,
          passCount,
          failCount,
          totalResponses: submissions.length,
          comments,
        });
      } else if (item.itemType === 'THRESHOLD') {
        const operator = item.operator ?? '>=';
        const targetValue = item.targetValue ?? 0;
        let metricSum = 0;
        let passCount = 0;
        let failCount = 0;

        for (const sub of responseMaps) {
          const entry = sub.map.get(item.itemId);
          const metricVal = entry?.metricValue ?? 0;
          metricSum += metricVal;
          const ok = compareThresholdValue(metricVal, operator, targetValue);
          if (ok) passCount += 1;
          else failCount += 1;
          const comment = (entry?.comment ?? '').trim();
          if (comment.length > 0 || !ok) {
            comments.push({
              expertId: sub.expertId,
              valueSummary: `${metricVal}${item.unit ?? ''} (${ok ? '达标' : '未达标'})`,
              comment,
            });
          }
        }

        const avgMetricValue = roundMetric4(metricSum / submissions.length);
        const ratio = item.majorityThresholdRatio ?? 0.5001;
        let passed: boolean;
        if (item.aggregationRule === 'AVG_THEN_COMPARE') {
          passed = compareThresholdValue(avgMetricValue, operator, targetValue);
        } else if (item.aggregationRule === 'UNANIMOUS_PASS') {
          passed = failCount === 0;
        } else {
          passed = passCount / submissions.length >= ratio;
        }

        if (effectiveGate && !passed) {
          failedGateItemIds.push(item.itemId);
        }

        itemEvaluations.push({
          itemId: item.itemId,
          dimensionId: dim.dimensionId,
          title: item.title,
          itemType: 'THRESHOLD',
          aggregationRule: item.aggregationRule,
          isGate: effectiveGate,
          isVeto: Boolean(item.isVeto),
          passed,
          avgMetricValue,
          operator,
          targetValue,
          unit: item.unit,
          passCount,
          failCount,
          totalResponses: submissions.length,
          comments,
        });
      } else {
        // TEXT
        for (const sub of responseMaps) {
          const comment = (sub.map.get(item.itemId)?.comment ?? '').trim();
          if (comment.length > 0) {
            comments.push({
              expertId: sub.expertId,
              valueSummary: '定性意见',
              comment,
            });
          }
        }
        itemEvaluations.push({
          itemId: item.itemId,
          dimensionId: dim.dimensionId,
          title: item.title,
          itemType: 'TEXT',
          aggregationRule: item.aggregationRule,
          isGate: false,
          isVeto: false,
          passed: null,
          totalResponses: submissions.length,
          comments,
        });
      }
    }

    dimensionAverages.push({
      dimensionId: dim.dimensionId,
      title: dim.title,
      maxScore: dimHasScore ? dimMaxScoreCents / 100 : undefined,
      avgScore: dimHasScore ? roundHalfUp2(dimScoreCentsSum / 100 / submissions.length) : undefined,
    });
  }

  const gatePassed =
    schema.verdictRule.requireAllGateItemsPass === false ? true : failedGateItemIds.length === 0;

  let rawScoreSum: number | null = null;
  let rawMaxScoreSum: number | null = null;
  let normalizedScore: number | null = null;
  let scoreCap: number | null = null;
  let finalScore: number | null = null;
  let capped = false;
  let passScore: number | null = null;
  let scorePassed = true;

  if (hasScoreItems && schema.verdictRule.evaluationMode !== 'GATE_ONLY') {
    let expertTotalCentsSum = 0;
    for (const sub of submissions) {
      const subTotals = calculateHybridSubmissionTotal(schema, sub.responses);
      expertTotalCentsSum += Math.round((subTotals.rawScoreSum ?? 0) * 100);
    }
    rawScoreSum = roundHalfUp2(expertTotalCentsSum / 100 / submissions.length);
    rawMaxScoreSum = rawMaxScoreCents / 100;

    if (
      schema.verdictRule.normalizeToTarget &&
      schema.verdictRule.totalTargetScore &&
      rawMaxScoreSum > 0
    ) {
      normalizedScore = roundHalfUp2(
        (rawScoreSum * schema.verdictRule.totalTargetScore) / rawMaxScoreSum,
      );
    } else {
      normalizedScore = rawScoreSum;
    }

    scoreCap =
      activeAttemptCap !== undefined
        ? activeAttemptCap
        : resolveAttemptScoreCap(retryPolicy, depth);
    capped = scoreCap !== null && normalizedScore > scoreCap;
    finalScore = capped && scoreCap !== null ? scoreCap : normalizedScore;
    passScore = schema.verdictRule.passScore ?? 0;
    scorePassed = finalScore >= passScore;
  }

  const passed = gatePassed && scorePassed;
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
    outcome,
    passed,
    gatePassed,
    scorePassed,
    rawScoreSum,
    rawMaxScoreSum,
    normalizedScore,
    scoreCap,
    finalScore,
    capped,
    passScore,
    failedGateItemIds,
    items: itemEvaluations,
    dimensionAverages,
  };
}

export function simulateRubricVerdict(
  schema: HybridRubricSchemaDTO,
  sampleCases?: HybridSimulationCaseInput[],
): HybridSimulationCaseResult[] {
  const cases =
    sampleCases && sampleCases.length > 0 ? sampleCases : buildDefaultHybridSimulationCases(schema);
  return cases.map((c, idx) => ({
    label: c.label ?? `试算样例 ${idx + 1}`,
    depth: c.depth ?? 1,
    verdict: evaluateExecutionVerdict({
      schema,
      retryPolicy: schema.defaultRetryPolicy,
      depth: c.depth ?? 1,
      activeAttemptCap: c.activeAttemptCap,
      submissions: c.submissions,
    }),
  }));
}

function buildIdealPassSubmission(
  schema: HybridRubricSchemaDTO,
  scoreFactor = 0.92,
): HybridSubmissionInput {
  const items: SubmissionItemResponseDTO[] = [];
  for (const dim of schema.dimensions) {
    for (const item of dim.items) {
      if (item.itemType === 'SCORE') {
        const raw = (item.maxScore ?? 0) * scoreFactor;
        const stepped = Math.min(
          item.maxScore ?? 0,
          Math.max(0, Math.round(raw / schema.scoreStep) * schema.scoreStep),
        );
        items.push({ itemId: item.itemId, scoreValue: stepped, comment: '' });
      } else if (item.itemType === 'PASS_FAIL') {
        items.push({ itemId: item.itemId, passedValue: true, comment: '' });
      } else if (item.itemType === 'THRESHOLD') {
        const t = item.targetValue ?? 0;
        const op = item.operator ?? '>=';
        const val = op === '<' || op === '<=' ? Math.max(0, t - 5) : t + 5;
        items.push({ itemId: item.itemId, metricValue: val, comment: '' });
      } else {
        items.push({ itemId: item.itemId, comment: '整体方案可行，按规范推进。' });
      }
    }
  }
  return { expertId: 'sim_expert_1', responses: { items }, overallComment: '建议通过。' };
}

function buildDefaultHybridSimulationCases(
  schema: HybridRubricSchemaDTO,
): HybridSimulationCaseInput[] {
  const cases: HybridSimulationCaseInput[] = [];
  const passSub1 = buildIdealPassSubmission(schema, 0.94);
  const passSub2 = buildIdealPassSubmission(schema, 0.9);

  cases.push({
    label: '全项达标 · 正常通过',
    depth: 1,
    submissions: [passSub1, passSub2],
  });

  const gateItem = schema.dimensions
    .flatMap((d) => d.items)
    .find(
      (it) =>
        (it.itemType === 'PASS_FAIL' || it.itemType === 'THRESHOLD') &&
        (it.isVeto || it.isGate || schema.verdictRule.evaluationMode === 'GATE_ONLY'),
    );

  if (gateItem) {
    const vetoFailSub = structuredClone(passSub1);
    const target = vetoFailSub.responses.items.find((x) => x.itemId === gateItem.itemId);
    if (target) {
      if (gateItem.itemType === 'PASS_FAIL') {
        target.passedValue = false;
        target.comment = '存在关键门禁不合规项';
      } else if (gateItem.itemType === 'THRESHOLD') {
        const tv = gateItem.targetValue ?? 0;
        const op = gateItem.operator ?? '>=';
        target.metricValue = op === '<' || op === '<=' ? tv + 10 : Math.max(0, tv - 20);
        target.comment = '实测指标未达到最低阈值';
      }
    }
    cases.push({
      label: gateItem.isVeto
        ? `触发一票否决（${gateItem.title}）`
        : `门禁未达标（${gateItem.title}）`,
      depth: 1,
      submissions: [vetoFailSub, passSub2],
    });
  }

  if (schema.verdictRule.evaluationMode !== 'GATE_ONLY') {
    const lowSub1 = buildIdealPassSubmission(schema, 0.55);
    const lowSub2 = buildIdealPassSubmission(schema, 0.6);
    const maxDepth = schema.defaultRetryPolicy.allowRetry
      ? (schema.defaultRetryPolicy.maxAttempts ?? 2)
      : 1;
    if (schema.defaultRetryPolicy.allowRetry) {
      cases.push({
        label: '总分不足 · 未通过可再评',
        depth: 1,
        submissions: [lowSub1, lowSub2],
      });
    }
    if (schema.defaultRetryPolicy.maxAttempts || !schema.defaultRetryPolicy.allowRetry) {
      cases.push({
        label: `达到再评终局（第 ${maxDepth} 次）· 未通过不可再评`,
        depth: maxDepth,
        submissions: [lowSub1, lowSub2],
      });
    }
  }

  return cases;
}
