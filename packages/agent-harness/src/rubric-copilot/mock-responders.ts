import type {
  HybridRubricDimensionDTO,
  HybridRubricItemDTO,
  PassVoteRule,
} from '../../../rubric-core/src/index.ts';
import type { MockModelResponder } from '../runner.ts';
import { getDraft, type HybridCopilotDraftPayload } from './draft.ts';
import type { HeuristicCompileResult } from './excel-heuristic.ts';
import { detectThresholdFromText } from '../../../infrastructure/src/excel/rule-text.ts';
import { objectiveThresholdMethod, roundToHalf } from './scoring-methods.ts';

// 离线示范用的模型回复（模型配置为 mock:// 时由 runner 调用）：
// Excel 编译直接交回启发式结果；工坊对话按关键词识别几类常见要求，调用与真模型相同的工具。

export function createExcelCompileMockResponder(
  preCompiled: HeuristicCompileResult,
): MockModelResponder {
  return async (messages) => {
    const alreadyCalledTools = messages.some((m) => m.role === 'tool');
    if (alreadyCalledTools) {
      return {
        content: `已完成 Excel 评分表编译，共生成 ${preCompiled.schemaJson.dimensions.length} 个维度、${preCompiled.aiInferences.length} 条评估项推断（含计分方式与客观项公式），请在评审里检查后确认。`,
        toolCalls: [],
      };
    }

    return {
      content: '',
      toolCalls: [
        {
          id: 'call_compile_excel',
          name: 'compile_hybrid_rubric',
          argumentsJson: JSON.stringify(preCompiled),
        },
      ],
    };
  };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findMentionedItems(
  draft: HybridCopilotDraftPayload,
  text: string,
): Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> {
  const hits: Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> = [];
  for (const dim of draft.schemaJson.dimensions) {
    for (const item of dim.items) {
      if (item.title && text.includes(item.title)) {
        hits.push({ dim, item });
      }
    }
  }
  // Prefer longer titles first so "客户试运行（一票否决核查）" isn't shadowed by "客户试运行"
  return hits.sort((a, b) => b.item.title.length - a.item.title.length);
}

function findMentionedDimensions(
  draft: HybridCopilotDraftPayload,
  text: string,
): HybridRubricDimensionDTO[] {
  return draft.schemaJson.dimensions.filter((d) => d.title && text.includes(d.title));
}

function extractQuotedName(text: string): string | null {
  const m = text.match(/[「“"‘'《]([^」”"’'》]{2,40})[」”"’'》]/);
  return m ? m[1].trim() : null;
}

export const copilotChatMockResponder: MockModelResponder = async (messages, _tools, ctx) => {
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const alreadyCalledTools = messages.some((m) => m.role === 'tool');
  const draft = getDraft(ctx);

  if (alreadyCalledTools && !lastUserMsg.includes('确定性校验未通过')) {
    return {
      content: `已根据要求更新评分模型并通过结构校验，可继续微调、试算，检查公式后保存并确认。`,
      toolCalls: [],
    };
  }

  const mentionedItems = findMentionedItems(draft, lastUserMsg);
  const mentionedDims = findMentionedDimensions(draft, lastUserMsg);

  // Case 1: Remove named item(s)
  if (/删除|移除|去掉/.test(lastUserMsg) && mentionedItems.length > 0) {
    return {
      content: '',
      toolCalls: mentionedItems.map((hit, idx) => ({
        id: `call_remove_${idx}`,
        name: 'remove_item',
        argumentsJson: JSON.stringify({ itemId: hit.item.itemId }),
      })),
    };
  }

  // Case 2: 修改主观计分项满分（一句话可改多项）
  const isExpertScore = (it: HybridRubricItemDTO) => it.scoring.method === 'EXPERT_SCORE';
  if (
    mentionedItems.some((h) => isExpertScore(h.item)) &&
    /(改为|改成|调整为|调为|设为|满分|分值)/.test(lastUserMsg)
  ) {
    const scoreUpdates: Array<{ id: string; name: string; argumentsJson: string }> = [];
    for (const hit of mentionedItems) {
      if (hit.item.scoring.method !== 'EXPERT_SCORE') continue;
      const re = new RegExp(
        `${escapeRegex(hit.item.title)}[^，。；;\n]{0,16}?(?:改为|改成|调整为|调为|设为|满分[为是]?|分值[为是]?)\\s*(\\d+(?:\\.\\d+)?)\\s*分?`,
      );
      const match = lastUserMsg.match(re);
      if (match) {
        const nextMax = roundToHalf(Number(match[1]));
        scoreUpdates.push({
          id: `call_score_${scoreUpdates.length}`,
          name: 'upsert_item',
          argumentsJson: JSON.stringify({
            dimensionId: hit.dim.dimensionId,
            itemId: hit.item.itemId,
            title: hit.item.title,
            method: 'EXPERT_SCORE',
            categoryTag: hit.item.categoryTag,
            bonus: hit.item.bonus ?? false,
            maxScore: nextMax,
            requireCommentBelowRatio: hit.item.scoring.requireCommentBelowRatio ?? 0.8,
          }),
        });
      }
    }
    if (scoreUpdates.length > 0) {
      return { content: '', toolCalls: scoreUpdates };
    }
  }

  // Case 3: 修改客观达标项（完成率达标 / 个数达标）的阈值（点名的项、点名的维度，或全部）
  const COMPARE_FORMULA_RE = /^\s*=?\s*(完成率|已完成)\s*>=\s*\d+(?:\.\d+)?\s*$/;
  const isCompareItem = (it: HybridRubricItemDTO) =>
    it.scoring.method === 'OBJECTIVE' &&
    it.scoring.kind === 'PASS_FAIL' &&
    COMPARE_FORMULA_RE.test(it.scoring.formula);
  const isUpdatingExistingThreshold =
    !/(新增|添加|增加|补充)/.test(lastUserMsg) &&
    /(阈值|完成率|达标率|覆盖率|不低于|不高于|>=|<=|%)/.test(lastUserMsg) &&
    /(改为|改成|调整为|调为|设为|提高到|降为|降低到)/.test(lastUserMsg);
  if (isUpdatingExistingThreshold) {
    const targetThresholds: Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> =
      [];
    const namedThresholds = mentionedItems.filter((h) => isCompareItem(h.item));
    if (namedThresholds.length > 0) {
      targetThresholds.push(...namedThresholds);
    } else if (mentionedDims.length > 0) {
      for (const d of mentionedDims) {
        for (const it of d.items) {
          if (isCompareItem(it)) targetThresholds.push({ dim: d, item: it });
        }
      }
    } else if (/所有|全部|统一/.test(lastUserMsg)) {
      for (const d of draft.schemaJson.dimensions) {
        for (const it of d.items) {
          if (isCompareItem(it)) targetThresholds.push({ dim: d, item: it });
        }
      }
    }

    if (targetThresholds.length > 0) {
      const detected = detectThresholdFromText(lastUserMsg);
      const valMatch = lastUserMsg.match(
        /(?:改为|改成|调整为|调为|设为|提高到|降为|降低到)\s*(?:>=|<=|≥|≤|不低于|不高于)?\s*(\d+(?:\.\d+)?)\s*(%|ms|s|次|个)?/,
      );
      const nextValue = valMatch ? Number(valMatch[1]) : detected.targetValue;
      if (nextValue !== undefined) {
        return {
          content: '',
          toolCalls: targetThresholds.map((hit, idx) => {
            const scoring = hit.item.scoring.method === 'OBJECTIVE' ? hit.item.scoring : undefined;
            const isRate = scoring?.formula.match(COMPARE_FORMULA_RE)?.[1] === '完成率';
            return {
              id: `call_thr_upd_${idx}`,
              name: 'upsert_item',
              argumentsJson: JSON.stringify({
                dimensionId: hit.dim.dimensionId,
                itemId: hit.item.itemId,
                title: hit.item.title,
                method: 'OBJECTIVE',
                objectiveKind: 'PASS_FAIL',
                categoryTag: hit.item.categoryTag,
                ...(scoring?.unit ? { unit: scoring.unit } : {}),
                ...(scoring?.allowNotApplicable ? { allowNotApplicable: true } : {}),
                formulaModel: isRate ? 'RATE_PASS' : 'COUNT_PASS',
                formula: isRate ? `完成率 >= ${nextValue}` : `已完成 >= ${Math.round(nextValue)}`,
              }),
            };
          }),
        };
      }
    }
  }

  // Case 4: 修改主观通过项的判定规则（全票 / 多数）
  const isUpdatingVoteRule =
    !/(新增|添加|增加|补充)/.test(lastUserMsg) &&
    (mentionedItems.length > 0 || mentionedDims.length > 0) &&
    /(多数通过|过半通过|全票通过)/.test(lastUserMsg);
  if (isUpdatingVoteRule) {
    const isExpertPass = (it: HybridRubricItemDTO) => it.scoring.method === 'EXPERT_PASS';
    const targets: Array<{ dim: HybridRubricDimensionDTO; item: HybridRubricItemDTO }> =
      mentionedItems.length > 0
        ? mentionedItems.filter((h) => isExpertPass(h.item))
        : mentionedDims.flatMap((d) =>
            d.items.filter(isExpertPass).map((item) => ({ dim: d, item })),
          );
    if (targets.length > 0) {
      const voteRule: PassVoteRule = /多数通过|过半通过/.test(lastUserMsg)
        ? 'MAJORITY'
        : 'UNANIMOUS';
      return {
        content: '',
        toolCalls: targets.map((hit, idx) => ({
          id: `call_vote_upd_${idx}`,
          name: 'upsert_item',
          argumentsJson: JSON.stringify({
            dimensionId: hit.dim.dimensionId,
            itemId: hit.item.itemId,
            title: hit.item.title,
            method: 'EXPERT_PASS',
            categoryTag: hit.item.categoryTag,
            voteRule,
          }),
        })),
      };
    }
  }

  // Case 5: Adjust verdict rule or retry policy
  if (/合格线|及格线|封顶|上限|再评|重评|次数/.test(lastUserMsg)) {
    const passMatch = lastUserMsg.match(/(?:合格线|及格线)[^\d]*(\d+(?:\.\d+)?)/);
    const maxAttemptsMatch = lastUserMsg.match(/最多(?:允许|可|支持)?\s*(\d+)\s*次/);
    const allowRetry = /不允许再评|禁止再评|不可再评/.test(lastUserMsg)
      ? false
      : /允许再评|开启再评/.test(lastUserMsg)
        ? true
        : undefined;
    const secondCapMatch = lastUserMsg.match(/第[二2]次[^\d]*(\d+(?:\.\d+)?)/);
    const thirdCapMatch = lastUserMsg.match(/第[三3]次[^\d]*(\d+(?:\.\d+)?)/);

    const caps = [...(draft.schemaJson.defaultRetryPolicy.attemptScoreCaps ?? [100, 90])];
    if (secondCapMatch) {
      if (caps.length < 2) caps.push(Number(secondCapMatch[1]));
      else caps[1] = Number(secondCapMatch[1]);
    }
    if (thirdCapMatch) {
      while (caps.length < 2) caps.push(90);
      if (caps.length < 3) caps.push(Number(thirdCapMatch[1]));
      else caps[2] = Number(thirdCapMatch[1]);
    }

    return {
      content: '',
      toolCalls: [
        {
          id: 'call_set_verdict',
          name: 'set_verdict_and_retry_rule',
          argumentsJson: JSON.stringify({
            ...(passMatch ? { passScore: Number(passMatch[1]) } : {}),
            ...(allowRetry !== undefined ? { allowRetry } : {}),
            ...(maxAttemptsMatch ? { maxAttempts: Number(maxAttemptsMatch[1]) } : {}),
            ...(secondCapMatch || thirdCapMatch ? { attemptScoreCaps: caps } : {}),
          }),
        },
      ],
    };
  }

  // Case 6: 新增全票通过的主观通过项（原「一票否决」）
  if (/否决|红线|门禁|通过项/.test(lastUserMsg)) {
    const targetDim = mentionedDims[0] ?? draft.schemaJson.dimensions[0];
    const customTitle = extractQuotedName(lastUserMsg);
    if (targetDim) {
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_veto',
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: targetDim.dimensionId,
              itemId: `veto_${Date.now().toString(36).slice(-4)}`,
              title: customTitle || '新增安全红线检查',
              method: 'EXPERT_PASS',
              voteRule: 'UNANIMOUS',
              categoryTag: 'SECURITY',
            }),
          },
        ],
      };
    }
  }

  // Case 7: 新增客观达标项（百分比按完成率，其余按个数）
  if (/阈值|覆盖率|完成率|达标|>=|<=/.test(lastUserMsg)) {
    const targetDim = mentionedDims[0] ?? draft.schemaJson.dimensions[0];
    const targetMatch = lastUserMsg.match(/(\d+(?:\.\d+)?)\s*(%|个|次|项|件|篇)?/);
    const customTitle = extractQuotedName(lastUserMsg);
    const threshold = objectiveThresholdMethod(
      /<=|不高于|小于等于/.test(lastUserMsg) ? '<=' : '>=',
      targetMatch ? Number(targetMatch[1]) : 80,
      targetMatch?.[2] || '%',
    );
    if (targetDim) {
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_threshold',
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: targetDim.dimensionId,
              itemId: `thr_${Date.now().toString(36).slice(-4)}`,
              title: customTitle || '新增量化指标通过项',
              method: 'OBJECTIVE',
              objectiveKind: 'PASS_FAIL',
              categoryTag: 'QUALITY',
              ...(threshold.scoring.unit ? { unit: threshold.scoring.unit } : {}),
              ...(threshold.formulaModel ? { formulaModel: threshold.formulaModel } : {}),
              formula: threshold.scoring.formula,
            }),
          },
        ],
      };
    }
  }

  // Case 8: Add TEXT or SCORE item
  if (/(新增|添加|增加)/.test(lastUserMsg) && /(文本|意见|评语|建议)/.test(lastUserMsg)) {
    const targetDim =
      mentionedDims[0] ?? draft.schemaJson.dimensions[draft.schemaJson.dimensions.length - 1];
    const customTitle = extractQuotedName(lastUserMsg);
    if (targetDim) {
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_text',
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: targetDim.dimensionId,
              itemId: `txt_${Date.now().toString(36).slice(-4)}`,
              title: customTitle || '专家综合评审与整改意见',
              method: 'EXPERT_COMMENT',
              categoryTag: 'COMMENT',
            }),
          },
        ],
      };
    }
  }

  if (/(新增|添加|增加)/.test(lastUserMsg) && /(\d+(?:\.\d+)?)\s*分/.test(lastUserMsg)) {
    const targetDim =
      mentionedDims[0] ?? draft.schemaJson.dimensions[draft.schemaJson.dimensions.length - 1];
    const scoreMatch = lastUserMsg.match(/(\d+(?:\.\d+)?)\s*分/);
    const customTitle = extractQuotedName(lastUserMsg);
    if (targetDim && scoreMatch) {
      return {
        content: '',
        toolCalls: [
          {
            id: 'call_add_score',
            name: 'upsert_item',
            argumentsJson: JSON.stringify({
              dimensionId: targetDim.dimensionId,
              itemId: `scr_${Date.now().toString(36).slice(-4)}`,
              title: customTitle || '新增评分项',
              method: 'EXPERT_SCORE',
              categoryTag: 'SCORE',
              bonus: /加分|附加/.test(lastUserMsg),
              maxScore: roundToHalf(Number(scoreMatch[1])),
              requireCommentBelowRatio: 0.8,
            }),
          },
        ],
      };
    }
  }

  // Fallback SOP enrichment on mentioned item or first item
  const targetItem = mentionedItems[0]?.item ?? draft.schemaJson.dimensions[0]?.items[0];
  if (targetItem) {
    return {
      content: '',
      toolCalls: [
        {
          id: 'call_update_sop',
          name: 'update_sop_section',
          argumentsJson: JSON.stringify({
            itemId: targetItem.itemId,
            markdownContent: `### ${targetItem.title}\n- **AI 补充口径**：${lastUserMsg.slice(0, 120)}`,
          }),
        },
      ],
    };
  }

  return {
    content: '已完成结构检查，可在右侧直接微调或发起试算。',
    toolCalls: [],
  };
};
