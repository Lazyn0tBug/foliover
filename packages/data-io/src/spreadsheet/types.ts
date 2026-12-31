import type { z } from 'zod';

/**
 * 表格双引擎公共契约（DOC-10-COMMON-CAPABILITIES §4）：
 * 零业务依赖，统一表达探针画像、三级分流策略、声明式列定义与预览结果。
 */

export class SpreadsheetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpreadsheetValidationError';
  }
}

export type SpreadsheetEngineKind =
  | 'SELF_DESCRIBING_META'
  | 'DUCKDB'
  | 'AI_HEADER_MAP_DUCKDB'
  | 'AI_SEMANTIC';

export type EnginePolicy = 'AUTO' | 'DETERMINISTIC_ONLY' | 'AI_REQUIRED_REVIEW';

export interface ImportRowError {
  /** Excel 原始行号（1-based，便于用户回表定位） */
  rowNo: number;
  column?: string;
  code: string;
  message: string;
}

export interface ImportPreview<T> {
  engine: SpreadsheetEngineKind;
  reason: string;
  requiresConfirmation: boolean;
  sheetName: string;
  totalRows: number;
  columnMapping?: Record<string, string>;
  validRows: Array<{ rowNo: number; data: T }>;
  errors: ImportRowError[];
  warnings: string[];
}

export interface TabularColumnDef<TValue = unknown> {
  /** 目标字段键名 */
  key: string;
  /** 标准中文表头 */
  label: string;
  /** 允许的常见表头别名 */
  aliases?: readonly string[];
  required?: boolean;
  /** 生成导入模板时的示例值 */
  example?: string;
  /** 生成导入模板时的下拉枚举校验 */
  enumValues?: readonly string[];
  /** 单列值 Zod 校验契约 */
  schema: z.ZodType<TValue>;
}

export interface ColumnMatchSummary {
  /** 源表头文本 -> 目标字段 key */
  columnMapping: Record<string, string>;
  matchedCount: number;
  requiredMatchedCount: number;
  requiredTotal: number;
  matchRatio: number;
}

export interface WorkbookProfile {
  hasMetaSheet: boolean;
  metaSheetName: string | null;
  primarySheetName: string | null;
  sheetCount: number;
  rowCount: number;
  columnCount: number;
  mergedCellCount: number;
  noteCount: number;
  headerRowNo: number | null;
  headers: string[];
  columnMatch: ColumnMatchSummary | null;
  recommendedEngine: SpreadsheetEngineKind;
  reason: string;
}

export type SpreadsheetProgressReporter = (stage: string, detail?: string) => void;

export interface EngineDecision {
  engine: SpreadsheetEngineKind;
  reason: string;
  requiresConfirmation: boolean;
  blockedReason?: string;
}
