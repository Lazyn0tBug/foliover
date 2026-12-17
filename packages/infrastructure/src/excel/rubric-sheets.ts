/**
 * 评分表抽取用到的判断：表头行定位、工作表角色判定（评分定义、已评分实例、专家名单、其他）、
 * 公式引用的工作表、候选评估项标题与两表标题重合度，以及从文字里识别比较符与阈值、一票否决用语。
 */
import type ExcelJS from 'exceljs';
import type { CompareOperator, ExcelExtractedRow } from './rubric-types.ts';

const HEADER_KEYWORD_RE =
  /(序号|维度|评审类别|类别|模块|分类|大类|评估项|评审项|评分项|评价内容|指标|条款|考核项|评审内容|评分标准|评审标准|标准|分值|总分值|满分|权重|占比|评审结果|备注|数据来源|题型|专家|单位|邮箱)/;

export const RUBRIC_HEADER_SIGNAL_RE =
  /(评估项|评审项|评分项|评价内容|指标|评审类别|维度|评分标准|评审标准|分值|总分值|满分|评审结果|评审内容|权重|占比)/;

export const VETO_PHRASE_RE =
  /(一票否决|红线|零容忍|必过|强否决|否决项|终验结果为[“"「]?不通过|评审结果为[“"「]?不通过|结果为[“"「]?不通过|直接不通过|不予通过|直接否决)/;

/**
 * 一行文字里有没有比较说法（符号或中文比较词）。后补的几个中文词（不少于、至少、不小于、
 * 不多于、不大于、达到）要紧跟数字才算，免得“达到要求”“至少由两名专家”这类话被当成阈值；
 * 写法与下面识别阈值的函数保持一致。“以上”“以内”是否含本数有歧义，不算。
 */
export const COMPARISON_TEXT_RE =
  /(>=|<=|==|>|<|≥|≤|不低于|不高于|不超过|大于等于|小于等于|(?:不少于|至少|不小于|不多于|不大于|达到)\s*\d)/;

export function detectOperatorAndTarget(text: string): {
  operator?: CompareOperator;
  targetValue?: number;
  unit?: string;
} {
  // Match expressions like ">= 80%", "≤200ms", "不低于90分", "大于等于 85%", "<= 150 ms", "不高于 200ms"
  const symMatch = text.match(/(>=|<=|==|>|<|≥|≤)\s*(\d+(?:\.\d+)?)\s*(%|ms|s|秒|次|个|分)?/i);
  if (symMatch) {
    const rawOp = symMatch[1];
    const op: CompareOperator =
      rawOp === '≥' ? '>=' : rawOp === '≤' ? '<=' : (rawOp as CompareOperator);
    return {
      operator: op,
      targetValue: Number(symMatch[2]),
      unit: symMatch[3] || undefined,
    };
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
    return {
      operator: op,
      targetValue: Number(cnMatch[2]),
      unit: cnMatch[3] || undefined,
    };
  }
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    return {
      operator: '>=',
      targetValue: Number(pctMatch[1]),
      unit: '%',
    };
  }
  return {};
}

export interface RawSheetRow {
  rowNo: number;
  cols: string[];
  notes: string[];
  uniqueNonEmptyCount: number;
}

export function detectHeaderRowIndex(rawRows: RawSheetRow[]): number {
  if (rawRows.length <= 1) return 0;
  const scanLimit = Math.min(6, rawRows.length);

  let bestIdx = 0;
  let bestScore = -Infinity;
  let row0KeywordHits = 0;

  for (let i = 0; i < scanLimit; i++) {
    const row = rawRows[i];
    const distinctCells = Array.from(new Set(row.cols.map((c) => c.trim()).filter(Boolean)));
    const keywordHits = distinctCells.filter((c) => HEADER_KEYWORD_RE.test(c)).length;
    if (i === 0) row0KeywordHits = keywordHits;

    // Merged full-width banner title row (all non-empty cells identical)
    if (distinctCells.length <= 1) {
      if (i === 0) bestScore = -100;
      continue;
    }

    const score = keywordHits * 10 + distinctCells.length;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  // Keep row 0 unless row 0 was a single-cell banner or a later row is clearly a real header
  if (bestIdx > 0) {
    const row0Distinct = new Set(rawRows[0].cols.map((c) => c.trim()).filter(Boolean)).size;
    const bestDistinct = Array.from(
      new Set(rawRows[bestIdx].cols.map((c) => c.trim()).filter(Boolean)),
    );
    const bestKeywordHits = bestDistinct.filter((c) => HEADER_KEYWORD_RE.test(c)).length;
    if (row0Distinct <= 1 || (bestKeywordHits >= 2 && bestKeywordHits > row0KeywordHits)) {
      return bestIdx;
    }
  }
  return 0;
}

export function extractFormulaSheetRefs(
  value: ExcelJS.CellValue,
  knownSheetNames: Set<string>,
): string[] {
  if (!value || typeof value !== 'object') return [];
  const formula =
    'formula' in value && typeof value.formula === 'string'
      ? value.formula
      : 'sharedFormula' in value && typeof value.sharedFormula === 'string'
        ? value.sharedFormula
        : '';
  if (!formula) return [];

  const refs: string[] = [];
  for (const name of knownSheetNames) {
    if (formula.includes(`${name}!`) || formula.includes(`'${name}'!`)) {
      refs.push(name);
    }
  }
  return refs;
}

export function classifySheetRole(
  sheetName: string,
  headers: string[],
  refsOtherRubricSheet: boolean,
): 'RUBRIC_DEFINITION' | 'SCORED_INSTANCE' | 'EXPERT_ROSTER' | 'OTHER' {
  const joinedHeaders = headers.join(' ');
  const rubricHeaderHits = headers.filter((h) => RUBRIC_HEADER_SIGNAL_RE.test(h)).length;

  const isRosterByName = /(专家信息|专家名单|专家库|人员名单|评审专家|评委名单)/.test(sheetName);
  const isRosterByHeader =
    /(专家|评委|姓名|人员)/.test(joinedHeaders) &&
    /(单位|部门|邮箱|电话|手机|职称)/.test(joinedHeaders) &&
    rubricHeaderHits < 2;
  if (isRosterByName || isRosterByHeader) {
    return 'EXPERT_ROSTER';
  }

  const expertScoreCols = headers.filter((h) =>
    /^(专家|评委)[A-Za-z0-9一二三四五六七八九十]+$/.test(h.trim()),
  );
  const hasInstanceOutcomeCols =
    /(最终得分|实际得分|项目目标|完成值)/.test(joinedHeaders) &&
    (expertScoreCols.length >= 2 || /(专家|评委)/.test(joinedHeaders));
  if (expertScoreCols.length >= 2 || hasInstanceOutcomeCols || refsOtherRubricSheet) {
    return 'SCORED_INSTANCE';
  }

  if (rubricHeaderHits >= 2) {
    return 'RUBRIC_DEFINITION';
  }

  return 'OTHER';
}

export function extractCandidateItemTitles(
  headers: string[],
  rows: ExcelExtractedRow[],
): Set<string> {
  const titleIdx = headers.findIndex((h) => /(评估项|评审项|评价内容|指标|条款|考核项)/.test(h));
  const fallbackIdx = headers.findIndex((h) => /(评分项|名称|要点)/.test(h));
  const colIdx = titleIdx >= 0 ? titleIdx : fallbackIdx >= 0 ? fallbackIdx : 1;

  const titles = new Set<string>();
  for (const row of rows) {
    const raw = (row.cells[colIdx] ?? '').trim();
    if (
      raw &&
      raw.length <= 60 &&
      !/^(合计|总计|总分|小计|序号|专家意见|评审意见)/.test(raw) &&
      !/^\d+$/.test(raw)
    ) {
      titles.add(raw);
    }
  }
  return titles;
}

export function titleOverlapRatio(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) {
    if (b.has(item)) shared += 1;
  }
  return shared / Math.min(a.size, b.size);
}
