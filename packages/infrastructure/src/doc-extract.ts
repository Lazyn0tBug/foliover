import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import type {
  CompareOperator,
  HybridRubricSchemaDTO,
  HybridVerdictResultDTO,
  SubmissionItemResponseDTO,
  SubmissionResponsesDTO,
} from '../../rubric-core/src/hybrid-types.ts';

export interface ExcelExtractedRow {
  sheetName: string;
  rowNo: number;
  cells: string[];
  notes: string[];
  joinedText: string;
  signals: {
    hasPercent: boolean;
    hasOperator: boolean;
    hasVetoKeyword: boolean;
    hasPassFailKeyword: boolean;
    hasWeightKeyword: boolean;
    hasTextKeyword: boolean;
    detectedOperator?: CompareOperator;
    detectedTargetValue?: number;
    detectedUnit?: string;
    detectedNumericValues: number[];
  };
}

export interface ExcelSheetSummary {
  sheetName: string;
  role: 'RUBRIC_DEFINITION' | 'SCORED_INSTANCE' | 'EXPERT_ROSTER' | 'OTHER';
  headerRowNo: number;
  dataRowCount: number;
  referencedBySheets: string[];
  rubricRichnessScore: number;
  selected: boolean;
  skipReason?: string;
}

export interface ExcelExtractedMatrix {
  sheetNames: string[];
  headersBySheet: Record<string, string[]>;
  rows: ExcelExtractedRow[];
  markdownSummary: string;
  totalNotesCount: number;
  hasMergedCells: boolean;
  sheetSummaries?: ExcelSheetSummary[];
  selectedSheetNames?: string[];
}

const HEADER_KEYWORD_RE =
  /(序号|维度|评审类别|类别|模块|分类|大类|评估项|评审项|评分项|评价内容|指标|条款|考核项|评审内容|评分标准|评审标准|标准|分值|总分值|满分|权重|占比|评审结果|备注|数据来源|题型|专家|单位|邮箱)/;

const RUBRIC_HEADER_SIGNAL_RE =
  /(评估项|评审项|评分项|评价内容|指标|评审类别|维度|评分标准|评审标准|分值|总分值|满分|评审结果|评审内容|权重|占比)/;

const VETO_PHRASE_RE =
  /(一票否决|红线|零容忍|必过|强否决|否决项|终验结果为[“"「]?不通过|评审结果为[“"「]?不通过|结果为[“"「]?不通过|直接不通过|不予通过|直接否决)/;

function detectOperatorAndTarget(text: string): {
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
    /(不低于|不少于|大于等于|达到|不高于|不超过|小于等于)\s*(\d+(?:\.\d+)?)\s*(%|ms|s|秒|次|个|分)?/i,
  );
  if (cnMatch) {
    const phrase = cnMatch[1];
    const op: CompareOperator =
      phrase === '不高于' || phrase === '不超过' || phrase === '小于等于' ? '<=' : '>=';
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

interface RawSheetRow {
  rowNo: number;
  cols: string[];
  notes: string[];
  uniqueNonEmptyCount: number;
}

function detectHeaderRowIndex(rawRows: RawSheetRow[]): number {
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

function extractFormulaSheetRefs(value: ExcelJS.CellValue, knownSheetNames: Set<string>): string[] {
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

function classifySheetRole(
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

function extractCandidateItemTitles(headers: string[], rows: ExcelExtractedRow[]): Set<string> {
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

function titleOverlapRatio(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) {
    if (b.has(item)) shared += 1;
  }
  return shared / Math.min(a.size, b.size);
}

export async function extractExcelForRubricCompile(buffer: Buffer): Promise<ExcelExtractedMatrix> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const nonEmptySheets = wb.worksheets.filter((ws) => ws.rowCount > 0 && ws.columnCount > 0);
  const allKnownSheetNames = new Set(nonEmptySheets.map((ws) => ws.name));

  const sheetNames: string[] = [];
  const headersBySheet: Record<string, string[]> = {};
  const allRows: ExcelExtractedRow[] = [];
  const rowsBySheet = new Map<string, ExcelExtractedRow[]>();
  const bannerBySheet = new Map<string, string>();
  const mdRowsBySheet = new Map<string, string[][]>();
  const headerRowNoBySheet = new Map<string, number>();
  const outgoingRefsBySheet = new Map<string, Set<string>>();
  const incomingRefsBySheet = new Map<string, Set<string>>();

  let totalNotesCount = 0;
  let hasMergedCells = false;

  for (const ws of nonEmptySheets) {
    sheetNames.push(ws.name);
    outgoingRefsBySheet.set(ws.name, new Set());
    if (!incomingRefsBySheet.has(ws.name)) incomingRefsBySheet.set(ws.name, new Set());

    const mergedMap = new Map<string, string>();
    const merges = (ws.model as { merges?: string[] }).merges ?? [];
    if (merges.length > 0) hasMergedCells = true;

    for (const rangeRef of merges) {
      const [startRef, endRef] = rangeRef.split(':');
      if (!startRef || !endRef) continue;
      const startCell = ws.getCell(startRef);
      const endCell = ws.getCell(endRef);
      const masterVal = cellText(startCell.value);
      for (let r = Number(startCell.row); r <= Number(endCell.row); r++) {
        for (let c = Number(startCell.col); c <= Number(endCell.col); c++) {
          mergedMap.set(`${r}:${c}`, masterVal);
        }
      }
    }

    const rawRows: RawSheetRow[] = [];
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const cols: string[] = [];
      const notes: string[] = [];
      let nonEmpty = false;

      for (let c = 1; c <= ws.columnCount; c++) {
        const cell = row.getCell(c);
        const refs = extractFormulaSheetRefs(cell.value, allKnownSheetNames);
        for (const target of refs) {
          if (target !== ws.name) {
            outgoingRefsBySheet.get(ws.name)!.add(target);
            if (!incomingRefsBySheet.has(target)) incomingRefsBySheet.set(target, new Set());
            incomingRefsBySheet.get(target)!.add(ws.name);
          }
        }

        const key = `${r}:${c}`;
        const val = mergedMap.has(key) ? mergedMap.get(key)! : cellText(cell.value);
        if (val) nonEmpty = true;
        cols.push(val.replace(/\|/g, '\\|').replace(/\r?\n/g, ' '));

        const noteText = extractCellNote(cell.note);
        if (noteText) {
          totalNotesCount += 1;
          notes.push(`[批注 C${c}] ${noteText.replace(/\r?\n/g, ' ')}`);
        }
      }

      if (!nonEmpty && notes.length === 0) continue;
      const uniqueNonEmptyCount = new Set(cols.map((c) => c.trim()).filter(Boolean)).size;
      rawRows.push({ rowNo: r, cols, notes, uniqueNonEmptyCount });
    }

    if (rawRows.length === 0) {
      headersBySheet[ws.name] = [];
      rowsBySheet.set(ws.name, []);
      mdRowsBySheet.set(ws.name, []);
      headerRowNoBySheet.set(ws.name, 1);
      continue;
    }

    const headerIdx = detectHeaderRowIndex(rawRows);
    const headerRow = rawRows[headerIdx];
    headersBySheet[ws.name] = headerRow.cols;
    headerRowNoBySheet.set(ws.name, headerRow.rowNo);

    if (headerIdx > 0) {
      const bannerTexts = rawRows
        .slice(0, headerIdx)
        .map((r) => Array.from(new Set(r.cols.map((c) => c.trim()).filter(Boolean))).join(' '))
        .filter(Boolean);
      if (bannerTexts.length > 0) {
        bannerBySheet.set(ws.name, bannerTexts.join(' / '));
      }
    }

    const sheetRows: ExcelExtractedRow[] = [];
    const mdRows: string[][] = [[...headerRow.cols, headerRow.notes.join('；')]];

    for (let i = headerIdx + 1; i < rawRows.length; i++) {
      const rr = rawRows[i];
      const joinedText = [...rr.cols, ...rr.notes].filter(Boolean).join(' | ');
      const opTarget = detectOperatorAndTarget(joinedText);
      const nums = Array.from(joinedText.matchAll(/(?<!\d)(\d+(?:\.\d+)?)(?!\d)/g))
        .map((m) => Number(m[1]))
        .filter((n) => Number.isFinite(n));

      const extractedRow: ExcelExtractedRow = {
        sheetName: ws.name,
        rowNo: rr.rowNo,
        cells: rr.cols,
        notes: rr.notes,
        joinedText,
        signals: {
          hasPercent: /%|百分比/.test(joinedText),
          hasOperator: /(>=|<=|==|>|<|≥|≤|不低于|不高于|不超过|大于等于|小于等于)/.test(joinedText),
          hasVetoKeyword: VETO_PHRASE_RE.test(joinedText),
          hasPassFailKeyword:
            /(是否|通过\/不通过|通过与否|合规检查|定性判断|一票否决|达标与否)/.test(joinedText),
          hasWeightKeyword: /(权重|占比)/.test(joinedText),
          hasTextKeyword: /(文本|简答|文字意见|建议|主要风险|定性意见|评语|开放意见|文字说明)/.test(
            joinedText,
          ),
          detectedOperator: opTarget.operator,
          detectedTargetValue: opTarget.targetValue,
          detectedUnit: opTarget.unit,
          detectedNumericValues: nums,
        },
      };
      sheetRows.push(extractedRow);
      allRows.push(extractedRow);
      mdRows.push([...rr.cols, rr.notes.join('；')]);
    }

    rowsBySheet.set(ws.name, sheetRows);
    mdRowsBySheet.set(ws.name, mdRows);
  }

  // Classify sheets and pick primary canonical rubric sheet(s)
  const initialMeta = sheetNames.map((name) => {
    const headers = headersBySheet[name] ?? [];
    const sRows = rowsBySheet.get(name) ?? [];
    const outRefs = Array.from(outgoingRefsBySheet.get(name) ?? []);
    const inRefs = Array.from(incomingRefsBySheet.get(name) ?? []);
    const role = classifySheetRole(name, headers, outRefs.length > 0);

    const rubricHeaderHits = headers.filter((h) => RUBRIC_HEADER_SIGNAL_RE.test(h)).length;
    const hasExplicitScoreCol = headers.some((h) => /(总分值|满分|分值)/.test(h));
    const hasContentCol = headers.some((h) => /(评审内容|评价内容)/.test(h));
    const hasSourceCol = headers.some((h) => /(数据来源|佐证)/.test(h));
    const hasNoteCol = headers.some((h) => /备注/.test(h));
    const rubricRichnessScore =
      rubricHeaderHits * 3 +
      (hasExplicitScoreCol ? 4 : 0) +
      (hasContentCol ? 3 : 0) +
      (hasSourceCol ? 2 : 0) +
      (hasNoteCol ? 2 : 0) +
      (inRefs.length > 0 ? 2 : 0) +
      Math.min(sRows.length, 20) * 0.1;

    return {
      sheetName: name,
      role,
      headerRowNo: headerRowNoBySheet.get(name) ?? 1,
      dataRowCount: sRows.length,
      referencedBySheets: inRefs,
      rubricRichnessScore: Math.round(rubricRichnessScore * 10) / 10,
      titles: extractCandidateItemTitles(headers, sRows),
      selected: false,
      skipReason: undefined as string | undefined,
    };
  });

  const defSheets = initialMeta.filter((m) => m.role === 'RUBRIC_DEFINITION' && m.dataRowCount > 0);
  if (defSheets.length > 0) {
    // Sort by richness descending so the richest canonical rubric sheet wins deduplication
    const sortedDefs = [...defSheets].sort((a, b) => b.rubricRichnessScore - a.rubricRichnessScore);
    const chosenDefs: typeof sortedDefs = [];

    for (const cand of sortedDefs) {
      const dupOf = chosenDefs.find((kept) => titleOverlapRatio(cand.titles, kept.titles) >= 0.6);
      if (dupOf) {
        cand.selected = false;
        cand.skipReason = `与主评分表「${dupOf.sheetName}」评估项高度重合（重复模板页），已自动去重`;
      } else {
        cand.selected = true;
        chosenDefs.push(cand);
      }
    }

    for (const m of initialMeta) {
      if (m.role === 'EXPERT_ROSTER') {
        m.selected = false;
        m.skipReason = '已识别为评审专家名单/人员信息表，非评分规则项，已自动跳过';
      } else if (m.role === 'SCORED_INSTANCE') {
        m.selected = false;
        m.skipReason =
          '已识别为具体项目打分实例表（含专家个人打分列或跨表公式引用），已跳过以避免重复提取';
      } else if (m.role === 'OTHER') {
        m.selected = false;
        m.skipReason = '未检测到标准评分表头结构，已作为辅助页跳过';
      }
    }
  } else {
    // Fallback when no sheet matched RUBRIC_DEFINITION explicitly (e.g., minimalist or custom-header workbooks)
    for (const m of initialMeta) {
      if (m.role === 'EXPERT_ROSTER') {
        m.selected = false;
        m.skipReason = '已识别为评审专家名单/人员信息表，已自动跳过';
      } else if (m.dataRowCount > 0) {
        m.selected = true;
      }
    }
    if (!initialMeta.some((m) => m.selected)) {
      for (const m of initialMeta) {
        if (m.dataRowCount > 0) {
          m.selected = true;
          m.skipReason = undefined;
        }
      }
    }
  }

  const sheetSummaries: ExcelSheetSummary[] = initialMeta.map(
    ({ titles: _titles, ...rest }) => rest,
  );
  const selectedSheetNames = sheetSummaries.filter((s) => s.selected).map((s) => s.sheetName);

  // Build concise, clean Markdown summary prioritizing selected sheets
  const mdParts: string[] = [];
  for (const summary of sheetSummaries) {
    if (!summary.selected) continue;
    const banner = bannerBySheet.get(summary.sheetName);
    mdParts.push(`## 工作表：${summary.sheetName}${banner ? `（${banner}）` : ''}`);
    const mdRows = mdRowsBySheet.get(summary.sheetName) ?? [];
    if (mdRows.length > 0) {
      const colCount = mdRows[0].length;
      const header = mdRows[0].map((v, i) => v || (i === colCount - 1 ? '批注补充' : `列${i + 1}`));
      mdParts.push(`| ${header.join(' | ')} |`);
      mdParts.push(`| ${header.map(() => '---').join(' | ')} |`);
      for (let i = 1; i < mdRows.length; i++) {
        mdParts.push(`| ${mdRows[i].join(' | ')} |`);
      }
    }
  }

  const skippedSheets = sheetSummaries.filter((s) => !s.selected);
  if (skippedSheets.length > 0) {
    const lines = skippedSheets.map(
      (s) => `- **${s.sheetName}** (${s.role}): ${s.skipReason ?? '已跳过'}`,
    );
    mdParts.push(`## 已识别并跳过的辅助/重复工作表\n${lines.join('\n')}`);
  }

  return {
    sheetNames,
    headersBySheet,
    rows: allRows,
    markdownSummary: mdParts.join('\n\n'),
    totalNotesCount,
    hasMergedCells,
    sheetSummaries,
    selectedSheetNames,
  };
}

export async function extractExcelToMarkdown(buffer: Buffer): Promise<string> {
  const extracted = await extractExcelForRubricCompile(buffer);
  return extracted.markdownSummary;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((t) => t.text ?? '')
        .join('')
        .trim();
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('result' in value && value.result !== undefined) {
      const res = value.result;
      if (res === null || res === undefined) return '';
      if (typeof res === 'object') {
        if (res instanceof Date) return res.toISOString().slice(0, 10);
        // Formula error objects like { error: '#REF!' } or { error: '#DIV/0!' }
        return '';
      }
      return String(res).trim();
    }
  }
  return '';
}

function extractCellNote(note: string | ExcelJS.Comment | undefined): string {
  if (!note) return '';
  if (typeof note === 'string') return note.trim();
  if (Array.isArray(note.texts)) {
    return note.texts
      .map((t) => t.text ?? '')
      .join('')
      .trim();
  }
  return '';
}

export async function extractWordToMarkdown(buffer: Buffer): Promise<string> {
  const result = await mammoth.extractRawText({ buffer });
  return result.value.trim();
}

export interface ImportedUserRow {
  rowNo: number;
  username: string;
  displayName: string;
  empNo?: string;
  deptCode: string;
  industryCode: string;
  platformRole: 'SYS_ADMIN' | 'BIZ_ADMIN' | 'USER';
  isExpert: boolean;
  initPassword: string;
}

export async function parseUserImportFile(ext: string, buffer: Buffer): Promise<ImportedUserRow[]> {
  const rows: ImportedUserRow[] = [];
  if (ext === '.csv') {
    const lines = buffer
      .toString('utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      rows.push({
        rowNo: i + 1,
        username: cols[0] ?? '',
        displayName: cols[1] ?? '',
        empNo: cols[2] || undefined,
        deptCode: cols[3] ?? '',
        industryCode: cols[4] ?? '',
        platformRole: normalizeRole(cols[5]),
        isExpert: cols[6] === '1' || cols[6]?.toLowerCase() === 'true' || cols[6] === '是',
        initPassword: cols[7] || 'Foliover@2026',
      });
    }
    return rows;
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return rows;
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const username = cellText(row.getCell(1).value);
    if (!username) continue;
    rows.push({
      rowNo: r,
      username,
      displayName: cellText(row.getCell(2).value),
      empNo: cellText(row.getCell(3).value) || undefined,
      deptCode: cellText(row.getCell(4).value),
      industryCode: cellText(row.getCell(5).value),
      platformRole: normalizeRole(cellText(row.getCell(6).value)),
      isExpert: ['1', 'true', '是'].includes(cellText(row.getCell(7).value).toLowerCase()),
      initPassword: cellText(row.getCell(8).value) || 'Foliover@2026',
    });
  }
  return rows;
}

function normalizeRole(val?: string): 'SYS_ADMIN' | 'BIZ_ADMIN' | 'USER' {
  const up = (val ?? '').trim().toUpperCase();
  if (up === 'SYS_ADMIN' || up === 'BIZ_ADMIN') return up;
  return 'USER';
}

export async function buildHybridExecutionExportWorkbook(params: {
  projectName: string;
  projectCode: string;
  stageName: string;
  activityTitle: string;
  depth: number;
  sequenceNo: number;
  rubric: HybridRubricSchemaDTO;
  verdict: HybridVerdictResultDTO;
  experts: Array<{
    displayName: string;
    computedTotalScore: number | null;
    overallComment: string;
    responses: SubmissionResponsesDTO;
  }>;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('混合评审汇总结果');

  const outcomeLabel =
    params.verdict.outcome === 'PASSED'
      ? '通过 (PASSED)'
      : params.verdict.outcome === 'FAILED_RETRYABLE'
        ? '未通过-可再评 (FAILED_RETRYABLE)'
        : '未通过-终局 (FAILED_FINAL)';

  ws.addRow(['项目编号', params.projectCode, '项目名称', params.projectName]);
  ws.addRow([
    '所属阶段',
    params.stageName,
    '评审活动',
    `${params.activityTitle}（有效深度第 ${params.depth} 次 / 序号 #${params.sequenceNo}）`,
  ]);
  ws.addRow([
    '判定模式',
    params.rubric.verdictRule.evaluationMode,
    '门禁校验',
    params.verdict.gatePassed
      ? '全部门禁通过'
      : `门禁失败 (${params.verdict.failedGateItemIds.join(', ')})`,
    '原始均分/折算分',
    params.verdict.normalizedScore ?? '-',
    '本次封顶上限',
    params.verdict.scoreCap ?? '无限制',
    '最终得分',
    params.verdict.finalScore ?? '-',
    '合格线',
    params.verdict.passScore ?? '-',
    '最终结论',
    outcomeLabel,
  ]);
  ws.addRow([]);

  const header = [
    '维度',
    '评估项',
    '题型',
    '门禁/否决',
    '标准/阈值',
    '聚合汇总结果',
    ...params.experts.map((e) => e.displayName),
  ];
  const headerRow = ws.addRow(header);
  headerRow.font = { bold: true };

  const itemVerdictMap = new Map(params.verdict.items.map((i) => [i.itemId, i]));
  const expertRespMaps = params.experts.map((e) => {
    const m = new Map<string, SubmissionItemResponseDTO>();
    for (const r of e.responses.items) {
      m.set(r.itemId, r);
    }
    return m;
  });

  for (const dim of params.rubric.dimensions) {
    for (const item of dim.items) {
      const iv = itemVerdictMap.get(item.itemId);
      const gateText = item.isVeto ? '一票否决' : item.isGate ? '关键门禁' : '-';

      let standardText = '-';
      let summaryText = '-';
      if (item.itemType === 'SCORE') {
        standardText = `满分 ${item.maxScore ?? 0}`;
        summaryText = `均分 ${iv?.avgScore ?? 0}`;
      } else if (item.itemType === 'PASS_FAIL') {
        standardText = item.aggregationRule === 'UNANIMOUS_PASS' ? '全票通过' : '多数通过';
        summaryText = `${iv?.passed ? '通过' : '不通过'} (${iv?.passCount ?? 0}/${iv?.totalResponses ?? 0})`;
      } else if (item.itemType === 'THRESHOLD') {
        standardText = `${item.operator ?? '>='} ${item.targetValue ?? 0}${item.unit ?? ''}`;
        summaryText = `均值 ${iv?.avgMetricValue ?? 0}${item.unit ?? ''} · ${iv?.passed ? '达标' : '未达标'}`;
      } else {
        standardText = '定性文字意见';
        summaryText = `收集 ${iv?.comments.length ?? 0} 条意见`;
      }

      const expertCells = expertRespMaps.map((m) => {
        const resp = m.get(item.itemId);
        if (!resp) return '-';
        if (item.itemType === 'SCORE') {
          return resp.comment
            ? `${resp.scoreValue ?? 0}（${resp.comment}）`
            : (resp.scoreValue ?? 0);
        }
        if (item.itemType === 'PASS_FAIL') {
          const tag = resp.passedValue ? '通过' : '不通过';
          return resp.comment ? `${tag}（${resp.comment}）` : tag;
        }
        if (item.itemType === 'THRESHOLD') {
          const val = `${resp.metricValue ?? 0}${item.unit ?? ''}`;
          return resp.comment ? `${val}（${resp.comment}）` : val;
        }
        return resp.comment || '-';
      });

      ws.addRow([
        dim.title,
        item.title,
        item.itemType,
        gateText,
        standardText,
        summaryText,
        ...expertCells,
      ]);
    }
  }

  if (params.verdict.finalScore !== null) {
    ws.addRow([
      '合计',
      '专家数值总分 / 最终裁定分',
      'SCORE',
      '-',
      params.verdict.passScore !== null ? `合格线 ${params.verdict.passScore}` : '-',
      `最终分 ${params.verdict.finalScore}${params.verdict.capped ? '（已封顶截断）' : ''}`,
      ...params.experts.map((e) => e.computedTotalScore ?? '-'),
    ]);
  }

  ws.addRow([]);
  ws.addRow(['专家综合评审意见']);
  for (const e of params.experts) {
    ws.addRow([e.displayName, e.overallComment || '无']);
  }

  ws.columns.forEach((col) => {
    col.width = 22;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
