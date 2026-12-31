import type ExcelJS from 'exceljs';
import { cellText, extractCellNote } from './cell-text.ts';
import type {
  ColumnMatchSummary,
  EngineDecision,
  EnginePolicy,
  SpreadsheetEngineKind,
  TabularColumnDef,
  WorkbookProfile,
} from './types.ts';

export const FOLIOVER_META_SHEET = '_foliover_meta';

/** 归一化表头文本：去首尾空白、去必填星号与括号后缀、转小写 */
export function normalizeHeaderLabel(raw: string): string {
  return raw
    .trim()
    .replace(/^\*+|\*+$/g, '')
    .replace(/[（(]\s*必填\s*[)）]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

/** 按声明式列定义匹配源表头（支持 label / aliases / key） */
export function matchTabularColumns(
  headers: readonly string[],
  columns: readonly TabularColumnDef[],
): ColumnMatchSummary {
  const lookup = new Map<string, string>();
  for (const col of columns) {
    lookup.set(normalizeHeaderLabel(col.label), col.key);
    lookup.set(normalizeHeaderLabel(col.key), col.key);
    for (const alias of col.aliases ?? []) {
      lookup.set(normalizeHeaderLabel(alias), col.key);
    }
  }

  const columnMapping: Record<string, string> = {};
  const matchedKeys = new Set<string>();
  for (const header of headers) {
    const trimmed = header.trim();
    if (!trimmed) continue;
    const key = lookup.get(normalizeHeaderLabel(trimmed));
    if (key && !matchedKeys.has(key)) {
      columnMapping[trimmed] = key;
      matchedKeys.add(key);
    }
  }

  const requiredCols = columns.filter((c) => c.required);
  const requiredMatchedCount = requiredCols.filter((c) => matchedKeys.has(c.key)).length;
  const matchRatio = columns.length > 0 ? matchedKeys.size / columns.length : 0;

  return {
    columnMapping,
    matchedCount: matchedKeys.size,
    requiredMatchedCount,
    requiredTotal: requiredCols.length,
    matchRatio,
  };
}

export interface ProfileWorkbookOptions {
  columns?: readonly TabularColumnDef[];
  metaSheetName?: string;
}

/**
 * 轻量结构探针（DOC-10-COMMON-CAPABILITIES §4.2）：
 * 扫描隐藏元数据、合并单元格、单元格批注与表头匹配度，输出推荐执行引擎。
 */
export function profileWorkbook(
  wb: ExcelJS.Workbook,
  opts: ProfileWorkbookOptions = {},
): WorkbookProfile {
  const metaName = opts.metaSheetName ?? FOLIOVER_META_SHEET;
  const metaSheet = wb.getWorksheet(metaName);
  const visibleSheets = wb.worksheets.filter(
    (ws) => ws.name !== metaName && ws.state !== 'veryHidden' && ws.state !== 'hidden',
  );
  const primary = visibleSheets[0] ?? wb.worksheets.find((ws) => ws.name !== metaName) ?? null;

  if (metaSheet) {
    return {
      hasMetaSheet: true,
      metaSheetName: metaName,
      primarySheetName: primary?.name ?? null,
      sheetCount: wb.worksheets.length,
      rowCount: primary?.rowCount ?? 0,
      columnCount: primary?.columnCount ?? 0,
      mergedCellCount: primary?.model.merges?.length ?? 0,
      noteCount: 0,
      headerRowNo: null,
      headers: [],
      columnMatch: null,
      recommendedEngine: 'SELF_DESCRIBING_META',
      reason: `检测到自描述元数据表 ${metaName}，走确定性元数据读回`,
    };
  }

  if (!primary) {
    return {
      hasMetaSheet: false,
      metaSheetName: null,
      primarySheetName: null,
      sheetCount: wb.worksheets.length,
      rowCount: 0,
      columnCount: 0,
      mergedCellCount: 0,
      noteCount: 0,
      headerRowNo: null,
      headers: [],
      columnMatch: null,
      recommendedEngine: 'DUCKDB',
      reason: '工作簿为空，无需 AI 解析',
    };
  }

  const mergedCellCount = primary.model.merges?.length ?? 0;
  let noteCount = 0;
  const scanRows = Math.min(primary.rowCount, 50);
  const scanCols = Math.min(primary.columnCount, 50);
  for (let r = 1; r <= scanRows; r++) {
    const row = primary.getRow(r);
    for (let c = 1; c <= scanCols; c++) {
      if (extractCellNote(row.getCell(c).note)) noteCount += 1;
    }
  }

  let headerRowNo: number | null = null;
  let headers: string[] = [];
  let fallbackRow1: string[] | null = null;
  const headerScanLimit = Math.min(primary.rowCount, 5);
  for (let r = 1; r <= headerScanLimit; r++) {
    const row = primary.getRow(r);
    const cells: string[] = [];
    for (let c = 1; c <= primary.columnCount; c++) {
      cells.push(cellText(row.getCell(c).value));
    }
    const nonEmpty = cells.filter(Boolean);
    if (nonEmpty.length >= 2) {
      headerRowNo = r;
      headers = cells;
      break;
    }
    if (r === 1 && nonEmpty.length === 1) {
      fallbackRow1 = cells;
    }
  }
  if (headerRowNo === null && fallbackRow1) {
    headerRowNo = 1;
    headers = fallbackRow1;
  }

  const columnMatch =
    headerRowNo !== null && opts.columns && opts.columns.length > 0
      ? matchTabularColumns(headers, opts.columns)
      : null;

  let recommendedEngine: SpreadsheetEngineKind = 'DUCKDB';
  let reason = '单行规整二维表，走 DuckDB 引擎批量处理';

  if (primary.rowCount === 0 || headerRowNo === null) {
    recommendedEngine = 'DUCKDB';
    reason = '工作表为空，无需 AI 解析';
  } else if (mergedCellCount > 0 || noteCount > 0) {
    recommendedEngine = 'AI_SEMANTIC';
    reason = `检测到非规则结构（合并单元格 ${mergedCellCount} 处、批注 ${noteCount} 处），走 AI 语义抽取`;
  } else if (columnMatch) {
    const requiredOk =
      columnMatch.requiredTotal > 0
        ? columnMatch.requiredMatchedCount === columnMatch.requiredTotal
        : columnMatch.matchRatio >= 0.6;
    if (!requiredOk) {
      recommendedEngine = 'AI_HEADER_MAP_DUCKDB';
      reason = `表头与标准列未完全匹配（命中 ${columnMatch.matchedCount} 列，必填 ${columnMatch.requiredMatchedCount}/${columnMatch.requiredTotal}），走 AI 表头映射 + DuckDB 全表清洗`;
    }
  }

  return {
    hasMetaSheet: false,
    metaSheetName: null,
    primarySheetName: primary.name,
    sheetCount: wb.worksheets.length,
    rowCount: primary.rowCount,
    columnCount: primary.columnCount,
    mergedCellCount,
    noteCount,
    headerRowNo,
    headers,
    columnMatch,
    recommendedEngine,
    reason,
  };
}

/** 结合业务引擎策略（AUTO / DETERMINISTIC_ONLY / AI_REQUIRED_REVIEW）做出最终路由裁决 */
export function decideEngine(
  profile: WorkbookProfile,
  policy: EnginePolicy = 'AUTO',
): EngineDecision {
  const engine = profile.recommendedEngine;
  const usesAi = engine === 'AI_HEADER_MAP_DUCKDB' || engine === 'AI_SEMANTIC';

  if (policy === 'DETERMINISTIC_ONLY' && usesAi) {
    return {
      engine,
      reason: profile.reason,
      requiresConfirmation: true,
      blockedReason: `当前场景已锁定确定性引擎，不允许走 AI 解析（${profile.reason}）`,
    };
  }

  const requiresConfirmation =
    usesAi || (policy === 'AI_REQUIRED_REVIEW' && engine !== 'SELF_DESCRIBING_META');

  return {
    engine,
    reason: profile.reason,
    requiresConfirmation,
  };
}
