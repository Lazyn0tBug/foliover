export { cellText, extractCellNote } from './cell-text.ts';
export {
  exportRowsViaDuckDb,
  readXlsxRowsWithDuckDb,
  type DuckDbRawRow,
  type DuckDbReadResult,
  type DuckDbReadXlsxOptions,
} from './duckdb-engine.ts';
export {
  XLSX_LIMITS,
  inspectZipDirectory,
  loadXlsxWorkbook,
  type XlsxGuardLimits,
} from './guard.ts';
export {
  importTabularWorkbook,
  type AiHeaderMapper,
  type AiHeaderMapperInput,
  type AiHeaderMapperResult,
  type ImportTabularOptions,
} from './importer.ts';
export {
  FOLIOVER_META_SHEET,
  decideEngine,
  matchTabularColumns,
  normalizeHeaderLabel,
  profileWorkbook,
  type ProfileWorkbookOptions,
} from './profiler.ts';
export { buildTabularTemplate, type BuildTabularTemplateOptions } from './template.ts';
export {
  SpreadsheetValidationError,
  type ColumnMatchSummary,
  type EngineDecision,
  type EnginePolicy,
  type ImportPreview,
  type ImportRowError,
  type SpreadsheetEngineKind,
  type TabularColumnDef,
  type WorkbookProfile,
} from './types.ts';
