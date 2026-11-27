import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import type { ScoringRubricSchemaDTO, SubmissionScoresDTO } from '../../rubric-core/src/types.ts';
import type { ItemAverageDTO } from '../../rubric-core/src/types.ts';

export async function extractExcelToMarkdown(buffer: Buffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  const parts: string[] = [];

  for (const ws of wb.worksheets) {
    if (ws.rowCount === 0 || ws.columnCount === 0) continue;
    parts.push(`## 工作表：${ws.name}`);

    // Map merged cells to master cell text
    const mergedMap = new Map<string, string>();
    const merges = (ws.model as { merges?: string[] }).merges ?? [];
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

    const rows: string[][] = [];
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
          notes.push(`[批注 C${c}] ${noteText.replace(/\r?\n/g, ' ')}`);
        }
      }

      if (!nonEmpty && notes.length === 0) continue;
      cols.push(notes.join('；'));
      rows.push(cols);
    }

    if (rows.length > 0) {
      const colCount = rows[0].length;
      const header = rows[0].map((v, i) => v || (i === colCount - 1 ? '批注补充' : `列${i + 1}`));
      parts.push(`| ${header.join(' | ')} |`);
      parts.push(`| ${header.map(() => '---').join(' | ')} |`);
      for (let i = 1; i < rows.length; i++) {
        parts.push(`| ${rows[i].join(' | ')} |`);
      }
    }
  }

  return parts.join('\n\n');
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

export async function buildRoundExportWorkbook(params: {
  projectName: string;
  projectCode: string;
  stageName: string;
  taskTitle: string;
  roundNo: number;
  avgScore: number;
  scoreCap: number;
  finalScore: number;
  passScore: number;
  isCapped: boolean;
  isPassed: boolean;
  rubric: ScoringRubricSchemaDTO;
  itemAverages: ItemAverageDTO[];
  experts: Array<{
    displayName: string;
    totalScore: number;
    overallComment: string;
    scores: SubmissionScoresDTO;
  }>;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('评审出分结果');

  ws.addRow(['项目编号', params.projectCode, '项目名称', params.projectName]);
  ws.addRow(['所属节点', params.stageName, '评审任务', `${params.taskTitle}（第 ${params.roundNo} 次）`]);
  ws.addRow([
    '平均分',
    params.avgScore,
    '本次满分阈值',
    params.scoreCap,
    '最终得分',
    params.finalScore,
    '是否截断',
    params.isCapped ? '是' : '否',
    '合格线',
    params.passScore,
    '判定结果',
    params.isPassed ? '合格' : '不合格',
  ]);
  ws.addRow([]);

  const header = ['维度', '评分项', '满分', '各专家均分', ...params.experts.map((e) => e.displayName)];
  const headerRow = ws.addRow(header);
  headerRow.font = { bold: true };

  const itemAvgMap = new Map(params.itemAverages.map((i) => [i.itemId, i.avgScore]));
  const expertScoreMaps = params.experts.map((e) => {
    const m = new Map<string, { score: number; comment: string }>();
    for (const d of e.scores.dimensions) {
      for (const it of d.items) {
        m.set(it.itemId, { score: it.score, comment: it.comment });
      }
    }
    return m;
  });

  for (const dim of params.rubric.dimensions) {
    for (const item of dim.items) {
      ws.addRow([
        dim.title,
        item.title,
        item.maxScore,
        itemAvgMap.get(item.itemId) ?? 0,
        ...expertScoreMaps.map((m) => m.get(item.itemId)?.score ?? 0),
      ]);
    }
  }

  ws.addRow([
    '合计',
    '专家个人总分',
    100,
    params.avgScore,
    ...params.experts.map((e) => e.totalScore),
  ]);
  ws.addRow([]);
  ws.addRow(['专家综合评审意见']);
  for (const e of params.experts) {
    ws.addRow([e.displayName, e.overallComment]);
  }

  ws.columns.forEach((col) => {
    col.width = 20;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
