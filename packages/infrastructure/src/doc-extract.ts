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

export interface ExcelExtractedMatrix {
  sheetNames: string[];
  headersBySheet: Record<string, string[]>;
  rows: ExcelExtractedRow[];
  markdownSummary: string;
  totalNotesCount: number;
  hasMergedCells: boolean;
}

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
  const cnMatch = text.match(/(不低于|不少于|大于等于|达到|不高于|不超过|小于等于)\s*(\d+(?:\.\d+)?)\s*(%|ms|s|秒|次|个|分)?/i);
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

export async function extractExcelForRubricCompile(buffer: Buffer): Promise<ExcelExtractedMatrix> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const sheetNames: string[] = [];
  const headersBySheet: Record<string, string[]> = {};
  const allRows: ExcelExtractedRow[] = [];
  const mdParts: string[] = [];
  let totalNotesCount = 0;
  let hasMergedCells = false;

  for (const ws of wb.worksheets) {
    if (ws.rowCount === 0 || ws.columnCount === 0) continue;
    sheetNames.push(ws.name);
    mdParts.push(`## 工作表：${ws.name}`);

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

    const mdRows: string[][] = [];
    for (let r = 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const cols: string[] = [];
      const notes: string[] = [];
      let nonEmpty = false;

      for (let c = 1; c <= ws.columnCount; c++) {
        const cell = row.getCell(c);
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

      if (mdRows.length === 0) {
        headersBySheet[ws.name] = cols;
      } else {
        const joinedText = [...cols, ...notes].filter(Boolean).join(' | ');
        const opTarget = detectOperatorAndTarget(joinedText);
        const nums = Array.from(joinedText.matchAll(/(?<!\d)(\d+(?:\.\d+)?)(?!\d)/g))
          .map((m) => Number(m[1]))
          .filter((n) => Number.isFinite(n));

        allRows.push({
          sheetName: ws.name,
          rowNo: r,
          cells: cols,
          notes,
          joinedText,
          signals: {
            hasPercent: /%|百分比/.test(joinedText),
            hasOperator: /(>=|<=|==|>|<|≥|≤|不低于|不高于|不超过|大于等于|小于等于)/.test(joinedText),
            hasVetoKeyword: /(一票否决|红线|零容忍|必过|强否决|否决项)/.test(joinedText),
            hasPassFailKeyword: /(是否|通过\/不通过|通过与否|合规检查|定性判断|一票否决|达标与否)/.test(joinedText),
            hasWeightKeyword: /(权重|占比)/.test(joinedText),
            hasTextKeyword: /(文本|简答|文字意见|建议|主要风险|定性意见|评语|开放意见|文字说明)/.test(joinedText),
            detectedOperator: opTarget.operator,
            detectedTargetValue: opTarget.targetValue,
            detectedUnit: opTarget.unit,
            detectedNumericValues: nums,
          },
        });
      }

      mdRows.push([...cols, notes.join('；')]);
    }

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

  return {
    sheetNames,
    headersBySheet,
    rows: allRows,
    markdownSummary: mdParts.join('\n\n'),
    totalNotesCount,
    hasMergedCells,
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
      return value.richText.map((t) => t.text ?? '').join('').trim();
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('result' in value && value.result !== undefined) {
      return String(value.result).trim();
    }
  }
  return '';
}

function extractCellNote(note: string | ExcelJS.Comment | undefined): string {
  if (!note) return '';
  if (typeof note === 'string') return note.trim();
  if (Array.isArray(note.texts)) {
    return note.texts.map((t) => t.text ?? '').join('').trim();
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
    const lines = buffer.toString('utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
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
    params.verdict.gatePassed ? '全部门禁通过' : `门禁失败 (${params.verdict.failedGateItemIds.join(', ')})`,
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
          return resp.comment ? `${resp.scoreValue ?? 0}（${resp.comment}）` : (resp.scoreValue ?? 0);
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

      ws.addRow([dim.title, item.title, item.itemType, gateText, standardText, summaryText, ...expertCells]);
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
