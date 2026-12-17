/**
 * 从评分表文字里识别阈值与否决条款：Excel 抽取（rubric-extract.ts 给每行打提示）、
 * AI 编译助手的离线规则编译与离线示范回复共用这一份，加词只改这里。
 */
import type { CompareOperator } from './rubric-types.ts';

export const VETO_CLAUSE_RE =
  /(一票否决|红线|零容忍|必过|强否决|否决项|终验结果为[“"「]?不通过|评审结果为[“"「]?不通过|结果为[“"「]?不通过|直接不通过|不予通过|直接否决)/;

/**
 * 一行文字里有没有比较说法（符号或中文比较词）。后补的几个中文词（不少于、至少、不小于、
 * 不多于、不大于、达到）要紧跟数字才算，免得“达到要求”“至少由两名专家”这类话被当成阈值；
 * 写法与下面识别阈值的函数保持一致。“以上”“以内”是否含本数有歧义，不算。
 */
export const COMPARISON_TEXT_RE =
  /(>=|<=|==|>|<|≥|≤|不低于|不高于|不超过|大于等于|小于等于|(?:不少于|至少|不小于|不多于|不大于|达到)\s*\d)/;

export function detectThresholdFromText(text: string): {
  operator?: CompareOperator;
  targetValue?: number;
  unit?: string;
} {
  const symMatch = text.match(/(>=|<=|==|>|<|≥|≤)\s*(\d+(?:\.\d+)?)\s*(%|ms|s|秒|次|个|分)?/i);
  if (symMatch) {
    const rawOp = symMatch[1];
    const op: CompareOperator =
      rawOp === '≥' ? '>=' : rawOp === '≤' ? '<=' : (rawOp as CompareOperator);
    return { operator: op, targetValue: Number(symMatch[2]), unit: symMatch[3] || undefined };
  }
  const cnMatch = text.match(
    /(不低于|不少于|不小于|至少|大于等于|达到|不高于|不超过|不多于|不大于|小于等于)\s*(\d+(?:\.\d+)?)\s*(%|ms|s|秒|次|个|分)?/i,
  );
  if (cnMatch) {
    const phrase = cnMatch[1];
    const op: CompareOperator =
      phrase === '不高于' ||
      phrase === '不超过' ||
      phrase === '不多于' ||
      phrase === '不大于' ||
      phrase === '小于等于'
        ? '<='
        : '>=';
    return { operator: op, targetValue: Number(cnMatch[2]), unit: cnMatch[3] || undefined };
  }
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    return { operator: '>=', targetValue: Number(pctMatch[1]), unit: '%' };
  }
  return {};
}
