// 从表格文字里识别阈值与否决条款：Excel 启发式编译与离线示范回复共用。

/** 从表格文字里识别出的比较符 */
export type CompareOperator = '>=' | '>' | '<=' | '<' | '==';

export const VETO_CLAUSE_RE =
  /(一票否决|红线|零容忍|必过|强否决|否决项|终验结果为[“"「]?不通过|评审结果为[“"「]?不通过|结果为[“"「]?不通过|直接不通过|不予通过|直接否决)/;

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
    /(不低于|不少于|大于等于|达到|不高于|不超过|小于等于)\s*(\d+(?:\.\d+)?)\s*(%|ms|s|秒|次|个|分)?/i,
  );
  if (cnMatch) {
    const phrase = cnMatch[1];
    const op: CompareOperator =
      phrase === '不高于' || phrase === '不超过' || phrase === '小于等于' ? '<=' : '>=';
    return { operator: op, targetValue: Number(cnMatch[2]), unit: cnMatch[3] || undefined };
  }
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    return { operator: '>=', targetValue: Number(pctMatch[1]), unit: '%' };
  }
  return {};
}
