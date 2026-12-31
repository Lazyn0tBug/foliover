import type ExcelJS from 'exceljs';
import { cellText, extractCellNote } from './cell-text.ts';
import { loadXlsxWorkbook, type XlsxGuardLimits } from './guard.ts';
import { FOLIOVER_META_SHEET, decideEngine, profileWorkbook } from './profiler.ts';
import {
  SpreadsheetValidationError,
  type EnginePolicy,
  type SpreadsheetEngineKind,
  type SpreadsheetProgressReporter,
  type WorkbookProfile,
} from './types.ts';

export interface WorkbookGridCellNote {
  rowNo: number;
  colNo: number;
  note: string;
}

export interface WorkbookGridSnapshot {
  sheetName: string;
  rowCount: number;
  columnCount: number;
  rows: Array<{ rowNo: number; cells: string[] }>;
  merges: string[];
  notes: WorkbookGridCellNote[];
  truncated: boolean;
}

export interface ExtractGridOptions {
  sheetName?: string;
  maxRows?: number;
  maxCols?: number;
}

/**
 * 抽取工作表的结构化网格快照（保留合并区域与单元格批注），供 Tier 3 AI 语义抽取使用。
 */
export function extractWorkbookGrid(
  wb: ExcelJS.Workbook,
  opts: ExtractGridOptions = {},
): WorkbookGridSnapshot {
  const ws =
    (opts.sheetName ? wb.getWorksheet(opts.sheetName) : undefined) ??
    wb.worksheets.find((s) => s.name !== FOLIOVER_META_SHEET && s.state !== 'veryHidden') ??
    wb.worksheets[0];
  if (!ws) {
    throw new SpreadsheetValidationError('工作簿中没有可解析的工作表');
  }

  const maxRows = opts.maxRows ?? 200;
  const maxCols = opts.maxCols ?? 40;
  const effectiveRows = Math.min(ws.rowCount, maxRows);
  const effectiveCols = Math.min(ws.columnCount, maxCols);
  const truncated = ws.rowCount > maxRows || ws.columnCount > maxCols;

  const rows: Array<{ rowNo: number; cells: string[] }> = [];
  const notes: WorkbookGridCellNote[] = [];

  for (let r = 1; r <= effectiveRows; r++) {
    const row = ws.getRow(r);
    const cells: string[] = [];
    let hasContent = false;
    for (let c = 1; c <= effectiveCols; c++) {
      const cell = row.getCell(c);
      const text = cellText(cell.value);
      cells.push(text);
      if (text) hasContent = true;
      const note = extractCellNote(cell.note);
      if (note) notes.push({ rowNo: r, colNo: c, note });
    }
    if (hasContent) rows.push({ rowNo: r, cells });
  }

  return {
    sheetName: ws.name,
    rowCount: ws.rowCount,
    columnCount: ws.columnCount,
    rows,
    merges: [...(ws.model.merges ?? [])],
    notes,
    truncated,
  };
}

export type AiSemanticExtractor<TResult> = (input: {
  grid: WorkbookGridSnapshot;
  profile: WorkbookProfile;
}) => Promise<{ data: TResult; warnings?: string[] }>;

export interface RouteSemanticImportOptions<TResult> {
  metaSheetName?: string;
  enginePolicy?: EnginePolicy;
  limits?: XlsxGuardLimits;
  gridLimits?: ExtractGridOptions;
  /** 可选阶段进度回调（可直接接入 LongJobReporter） */
  onProgress?: SpreadsheetProgressReporter;
  /** Tier 1：命中自描述元数据表时的确定性读取器 */
  metaReader?: (wb: ExcelJS.Workbook) => Promise<TResult> | TResult;
  /** Tier 3：无元数据或复杂外部表时的 AI 语义抽取器 */
  aiExtractor?: AiSemanticExtractor<TResult>;
}

export interface RoutedSemanticResult<TResult> {
  engine: Extract<SpreadsheetEngineKind, 'SELF_DESCRIBING_META' | 'AI_SEMANTIC'>;
  reason: string;
  requiresConfirmation: boolean;
  data: TResult;
  warnings: string[];
}

/**
 * 自描述回传表（Tier 1）与外部复杂语义表（Tier 3）的统一路由入口（DOC-10-COMMON-CAPABILITIES §4.2–4.3）：
 * - 含 `_foliover_meta` 时走确定性元数据读回（`requiresConfirmation: false`）；
 * - 无元数据（如外部自由格式打分表、外部评分模型）时走 AI 语义抽取并强制 `requiresConfirmation: true`。
 */
export async function routeSemanticWorkbookImport<TResult>(
  buffer: Buffer,
  opts: RouteSemanticImportOptions<TResult>,
): Promise<RoutedSemanticResult<TResult>> {
  opts.onProgress?.('GUARDING', '正在校验工作簿安全与结构');
  const wb = await loadXlsxWorkbook(buffer, opts.limits);
  opts.onProgress?.('PROFILING', '正在识别表格元数据与布局特征');
  const profile = profileWorkbook(wb, { metaSheetName: opts.metaSheetName });
  const policy = opts.enginePolicy ?? 'AI_REQUIRED_REVIEW';

  if (profile.hasMetaSheet) {
    if (!opts.metaReader) {
      throw new SpreadsheetValidationError('检测到自描述元数据表，但未提供元数据读取器');
    }
    opts.onProgress?.('PARSING', '正在按自描述元数据确定性读回');
    const data = await opts.metaReader(wb);
    return {
      engine: 'SELF_DESCRIBING_META',
      reason: profile.reason,
      requiresConfirmation: false,
      data,
      warnings: [],
    };
  }

  // 无自描述元数据：按复杂语义表处理，检查策略是否放行 AI
  const semanticProfile: WorkbookProfile = {
    ...profile,
    recommendedEngine: 'AI_SEMANTIC',
    reason:
      profile.recommendedEngine === 'AI_SEMANTIC'
        ? profile.reason
        : '未检测到自描述元数据，按外部自由格式表走 AI 语义抽取',
  };
  const decision = decideEngine(semanticProfile, policy);
  if (decision.blockedReason) {
    throw new SpreadsheetValidationError(decision.blockedReason);
  }
  if (!opts.aiExtractor) {
    throw new SpreadsheetValidationError('该文件不是系统导出的标准回传模板，且当前未启用 AI 解析');
  }

  const maxRows = opts.gridLimits?.maxRows ?? 200;
  const maxCols = opts.gridLimits?.maxCols ?? 40;
  opts.onProgress?.('AI_MAPPING', '正在通过 AI 抽取复杂表格语义');
  const grid = extractWorkbookGrid(wb, {
    sheetName: profile.primarySheetName ?? undefined,
    ...opts.gridLimits,
    maxRows,
    maxCols,
  });
  const extracted = await opts.aiExtractor({ grid, profile: semanticProfile });
  const warnings = [...(extracted.warnings ?? [])];
  if (grid.truncated) {
    warnings.push(
      `原工作表超出单次语义抽取窗口，已截断前 ${maxRows} 行 × ${maxCols} 列，请仔细核对`,
    );
  }

  return {
    engine: 'AI_SEMANTIC',
    reason: decision.reason,
    requiresConfirmation: true,
    data: extracted.data,
    warnings,
  };
}
