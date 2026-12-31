/**
 * 线下统一打分表的导出与确定性读回（DOC-02 §9.4）：
 * - 针对单次评审轮次（项目）导出统一 .xlsx：每个评估项一行、每位有效专家一列；
 * - 客观项同表展示已冻结的录入个数与算出分数/通过结果，代表专家认可；
 * - 隐藏工作表 `_foliover_meta` 记录 executionId、评估项行号与专家列号，上传读回 100% 确定性不靠猜。
 */
import ExcelJS from 'exceljs';
import {
  SpreadsheetValidationError,
  routeSemanticWorkbookImport,
  type AiSemanticExtractor,
  type EnginePolicy,
  type RoutedSemanticResult,
} from '../../../data-io/src/spreadsheet/index.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import type {
  ExpertScoreDTO,
  HybridRubricSchemaDTO,
  ItemScoreDTO,
} from '../../../rubric-core/src/hybrid-types.ts';
import { itemSource, itemType } from '../../../rubric-core/src/hybrid-types.ts';
import { describeItemRule } from '../../../rubric-core/src/hybrid-verdict.ts';
import type { ExecutionObjectiveValue } from '../../../domain/src/review/types.ts';
import { cellText } from './cell-text.ts';
import { loadXlsxWorkbook } from './xlsx-guard.ts';

const MAIN_SHEET_NAME = '打分表';
const META_SHEET_NAME = '_foliover_meta';

export interface OfflineScoreSheetTemplateInput {
  executionId: string;
  projectCode: string;
  projectName: string;
  stageName: string;
  activityTitle: string;
  depth: number;
  sequenceNo: number;
  rubric: HybridRubricSchemaDTO;
  objectiveValues: readonly ExecutionObjectiveValue[];
  experts: ReadonlyArray<{ userId: string; displayName: string }>;
}

export interface ParsedExpertSheetEntry {
  expertId: string;
  displayName: string;
  score: ExpertScoreDTO;
}

export interface OfflineScoreSheetParseResult {
  entries: ParsedExpertSheetEntry[];
  errors: string[];
}

function formatObjectiveResult(
  item: HybridRubricSchemaDTO['dimensions'][number]['items'][number],
  val: ExecutionObjectiveValue | undefined,
): string {
  if (!val) return '未录入';
  const type = itemType(item);
  if (val.notApplicable) {
    return type === 'SCORE' ? `不适用（按 ${val.resultScore ?? 0} 分计）` : '不适用（不参与判定）';
  }
  const counts = `${val.actual ?? '-'}/${val.target ?? '-'}`;
  if (type === 'SCORE') {
    return `${val.resultScore ?? '-'} 分（${counts}）`;
  }
  const passText = val.resultPassed === true ? '通过' : val.resultPassed === false ? '不通过' : '-';
  return `${passText}（${counts}）`;
}

export async function buildOfflineScoreSheetWorkbook(
  input: OfflineScoreSheetTemplateInput,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(MAIN_SHEET_NAME);
  const meta = wb.addWorksheet(META_SHEET_NAME, { state: 'veryHidden' });

  ws.addRow(['项目编号', input.projectCode, '项目名称', input.projectName]);
  ws.addRow([
    '所属阶段',
    input.stageName,
    '评审',
    `${input.activityTitle}（第 ${input.depth} 次 / 序号 #${input.sequenceNo}）`,
  ]);
  ws.addRow([
    '填写说明',
    '主观计分项填数字（可附说明，如 28（架构清晰））；主观通过项填「通过」或「不通过」（可附说明）；意见项填文字；客观项已显示冻结结果供确认，无需修改；底部填写各位专家综合意见。',
  ]);
  ws.addRow([]);

  const baseCols = ['维度', '评估项', '来源', '种类', '规则', '客观结果'];
  const headerRow = ws.addRow([...baseCols, ...input.experts.map((e) => e.displayName)]);
  headerRow.font = { bold: true };

  const objByItem = new Map(input.objectiveValues.map((v) => [v.itemId, v]));
  const typeLabel: Record<string, string> = {
    SCORE: '计分项',
    PASS_FAIL: '通过项',
    TEXT: '意见项',
  };

  meta.addRow(['META_VERSION', '1']);
  meta.addRow(['EXECUTION_ID', input.executionId]);
  input.experts.forEach((exp, idx) => {
    const colNo = baseCols.length + 1 + idx;
    meta.addRow(['EXPERT', String(colNo), exp.userId, exp.displayName]);
  });

  for (const dim of input.rubric.dimensions) {
    for (const item of dim.items) {
      const source = itemSource(item);
      const type = itemType(item);
      const isObjective = source === 'OBJECTIVE';
      const objCell = isObjective ? formatObjectiveResult(item, objByItem.get(item.itemId)) : '';
      const row = ws.addRow([
        dim.title,
        item.bonus ? `${item.title}（加分项）` : item.title,
        isObjective ? '客观' : '主观',
        typeLabel[type] ?? type,
        describeItemRule(item),
        objCell,
        ...input.experts.map(() => (isObjective ? '客观项（同表认可）' : '')),
      ]);
      if (isObjective) {
        row.font = { color: { argb: 'FF64748B' } };
      }
      meta.addRow(['ITEM', String(row.number), item.itemId, type, source]);
    }
  }

  const overallRow = ws.addRow([
    '综合意见',
    '专家综合评审意见',
    '',
    '',
    '',
    '',
    ...input.experts.map(() => ''),
  ]);
  overallRow.font = { bold: true };
  meta.addRow(['OVERALL_COMMENT_ROW', String(overallRow.number)]);

  ws.columns.forEach((col, i) => {
    col.width = i < 2 ? 22 : i === 4 ? 28 : i === 5 ? 20 : i < 4 ? 10 : 18;
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

/** 解析「28」或「28（说明）」或「28 (说明)」 */
function parseScoreCell(raw: string): { score: number; comment: string } | null {
  const trimmed = raw.trim();
  const match = /^(-?\d+(?:\.\d+)?)\s*(?:[（(]([\s\S]*)[）)])?$/.exec(trimmed);
  if (!match) return null;
  const score = Number(match[1]);
  if (!Number.isFinite(score)) return null;
  return { score, comment: (match[2] ?? '').trim() };
}

/** 解析「通过 / 不通过（说明）」 */
function parsePassCell(raw: string): { passed: boolean; comment: string } | null {
  const trimmed = raw.trim();
  const match = /^(通过|不通过|是|否|PASS|FAIL|Y|N)\s*(?:[（(]([\s\S]*)[）)])?$/i.exec(trimmed);
  if (!match) return null;
  const token = match[1]!.toUpperCase();
  const passed = token === '通过' || token === '是' || token === 'PASS' || token === 'Y';
  return { passed, comment: (match[2] ?? '').trim() };
}

export async function parseOfflineScoreSheetWorkbook(input: {
  buffer: Buffer;
  expectedExecutionId: string;
  rubric: HybridRubricSchemaDTO;
}): Promise<OfflineScoreSheetParseResult> {
  const wb = await loadXlsxWorkbook(input.buffer);
  return parseScoreSheetFromWorkbook(wb, input.expectedExecutionId, input.rubric);
}

/**
 * 统一三级路由入口（DOC-10-COMMON-CAPABILITIES §4.2）：
 * - 系统导出的打分表（含 `_foliover_meta`）走 Tier 1 确定性读回（`requiresConfirmation: false`）；
 * - 外部自由格式打分表（无元数据）在提供 `aiExtractor` 且策略放行时走 Tier 3 AI 语义抽取并强制 `requiresConfirmation: true`。
 */
export async function previewOfflineScoreSheetWorkbook(input: {
  buffer: Buffer;
  expectedExecutionId: string;
  rubric: HybridRubricSchemaDTO;
  enginePolicy?: EnginePolicy;
  aiExtractor?: AiSemanticExtractor<OfflineScoreSheetParseResult>;
}): Promise<RoutedSemanticResult<OfflineScoreSheetParseResult>> {
  try {
    return await routeSemanticWorkbookImport<OfflineScoreSheetParseResult>(input.buffer, {
      metaSheetName: META_SHEET_NAME,
      enginePolicy: input.enginePolicy ?? 'AI_REQUIRED_REVIEW',
      metaReader: (wb) => parseScoreSheetFromWorkbook(wb, input.expectedExecutionId, input.rubric),
      aiExtractor: input.aiExtractor,
    });
  } catch (err) {
    if (err instanceof SpreadsheetValidationError) {
      throw new DomainError('VALIDATION_ERROR', err.message);
    }
    throw err;
  }
}

function parseScoreSheetFromWorkbook(
  wb: ExcelJS.Workbook,
  expectedExecutionId: string,
  rubric: HybridRubricSchemaDTO,
): OfflineScoreSheetParseResult {
  const ws = wb.getWorksheet(MAIN_SHEET_NAME);
  const meta = wb.getWorksheet(META_SHEET_NAME);
  if (!ws || !meta) {
    return {
      entries: [],
      errors: ['该文件不是系统导出的线下打分表模板（缺少打分表或校验元数据）'],
    };
  }

  let execId = '';
  let overallRowNo = 0;
  const itemRows: Array<{ rowNo: number; itemId: string; type: string; source: string }> = [];
  const expertCols: Array<{ colNo: number; userId: string; displayName: string }> = [];

  for (let r = 1; r <= meta.rowCount; r++) {
    const row = meta.getRow(r);
    const kind = cellText(row.getCell(1).value).trim();
    if (kind === 'EXECUTION_ID') {
      execId = cellText(row.getCell(2).value).trim();
    } else if (kind === 'OVERALL_COMMENT_ROW') {
      overallRowNo = Number(cellText(row.getCell(2).value).trim());
    } else if (kind === 'ITEM') {
      itemRows.push({
        rowNo: Number(cellText(row.getCell(2).value).trim()),
        itemId: cellText(row.getCell(3).value).trim(),
        type: cellText(row.getCell(4).value).trim(),
        source: cellText(row.getCell(5).value).trim(),
      });
    } else if (kind === 'EXPERT') {
      expertCols.push({
        colNo: Number(cellText(row.getCell(2).value).trim()),
        userId: cellText(row.getCell(3).value).trim(),
        displayName: cellText(row.getCell(4).value).trim(),
      });
    }
  }

  if (!execId || execId !== expectedExecutionId) {
    return {
      entries: [],
      errors: ['上传的打分表不属于当前评审轮次，请核对后重新上传'],
    };
  }

  const itemTitleById = new Map<string, string>();
  for (const dim of rubric.dimensions) {
    for (const item of dim.items) itemTitleById.set(item.itemId, item.title);
  }
  const subjectiveRows = itemRows.filter(
    (r) => r.source === 'SUBJECTIVE' && itemTitleById.has(r.itemId),
  );

  const entries: ParsedExpertSheetEntry[] = [];
  const errors: string[] = [];

  for (const exp of expertCols) {
    const overallText =
      overallRowNo > 0 ? cellText(ws.getRow(overallRowNo).getCell(exp.colNo).value).trim() : '';
    const rawCells = subjectiveRows.map((ir) => ({
      ...ir,
      raw: cellText(ws.getRow(ir.rowNo).getCell(exp.colNo).value).trim(),
    }));
    const hasAnyInput = overallText.length > 0 || rawCells.some((c) => c.raw.length > 0);
    if (!hasAnyInput) continue;

    const items: ItemScoreDTO[] = [];
    for (const cell of rawCells) {
      const title = itemTitleById.get(cell.itemId) ?? cell.itemId;
      if (cell.type === 'SCORE') {
        if (!cell.raw) {
          errors.push(`第 ${cell.rowNo} 行 · ${exp.displayName}（${title}）：未填写分数`);
          continue;
        }
        const parsed = parseScoreCell(cell.raw);
        if (!parsed) {
          errors.push(
            `第 ${cell.rowNo} 行 · ${exp.displayName}（${title}）：分数「${cell.raw}」格式无效，请填数字（可附括号说明）`,
          );
          continue;
        }
        items.push({ itemId: cell.itemId, score: parsed.score, comment: parsed.comment });
      } else if (cell.type === 'PASS_FAIL') {
        if (!cell.raw) {
          errors.push(`第 ${cell.rowNo} 行 · ${exp.displayName}（${title}）：未填写通过/不通过`);
          continue;
        }
        const parsed = parsePassCell(cell.raw);
        if (!parsed) {
          errors.push(
            `第 ${cell.rowNo} 行 · ${exp.displayName}（${title}）：「${cell.raw}」无法识别，请填「通过」或「不通过」（可附括号说明）`,
          );
          continue;
        }
        items.push({ itemId: cell.itemId, passed: parsed.passed, comment: parsed.comment });
      } else {
        items.push({ itemId: cell.itemId, comment: cell.raw });
      }
    }

    entries.push({
      expertId: exp.userId,
      displayName: exp.displayName,
      score: { items, overallComment: overallText },
    });
  }

  if (entries.length === 0 && errors.length === 0) {
    errors.push('打分表中未检测到任何已填写的专家评分列');
  }

  return { entries, errors };
}
