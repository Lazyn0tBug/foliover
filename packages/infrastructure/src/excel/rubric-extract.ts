/**
 * 读取上传的评分表 Excel，整理成 AI 编译助手要用的矩阵：逐表找表头、展开合并单元格、收集批注，
 * 判定哪些工作表是评分定义并选出要编译的表，生成给模型看的摘要。
 */
import { loadXlsxWorkbook } from './xlsx-guard.ts';
import { cellText, extractCellNote } from './cell-text.ts';
import {
  RUBRIC_HEADER_SIGNAL_RE,
  type RawSheetRow,
  classifySheetRole,
  detectHeaderRowIndex,
  extractCandidateItemTitles,
  extractFormulaSheetRefs,
  titleOverlapRatio,
} from './rubric-sheets.ts';
import { COMPARISON_TEXT_RE, VETO_CLAUSE_RE, detectThresholdFromText } from './rule-text.ts';
import type { ExcelExtractedMatrix, ExcelExtractedRow, ExcelSheetSummary } from './rubric-types.ts';

export async function extractExcelForRubricCompile(buffer: Buffer): Promise<ExcelExtractedMatrix> {
  const wb = await loadXlsxWorkbook(buffer);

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
      // 合并范围来自文件本身，可能远超已用区域（如整列合并）；只展开到已用区域为止
      const lastRow = Math.min(Number(endCell.row), ws.rowCount);
      const lastCol = Math.min(Number(endCell.col), ws.columnCount);
      for (let r = Number(startCell.row); r <= lastRow; r++) {
        for (let c = Number(startCell.col); c <= lastCol; c++) {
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
      const opTarget = detectThresholdFromText(joinedText);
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
          hasOperator: COMPARISON_TEXT_RE.test(joinedText),
          hasVetoKeyword: VETO_CLAUSE_RE.test(joinedText),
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
