import { readXlsxRowsWithDuckDb } from './duckdb-engine.ts';
import { loadXlsxWorkbook, type XlsxGuardLimits } from './guard.ts';
import { decideEngine, profileWorkbook } from './profiler.ts';
import {
  SpreadsheetValidationError,
  type EnginePolicy,
  type ImportPreview,
  type ImportRowError,
  type SpreadsheetProgressReporter,
  type TabularColumnDef,
} from './types.ts';

export interface AiHeaderMapperInput {
  headers: readonly string[];
  sampleRows: ReadonlyArray<Record<string, string>>;
  columns: ReadonlyArray<{
    key: string;
    label: string;
    aliases?: readonly string[];
    required?: boolean;
  }>;
}

export interface AiHeaderMapperResult {
  /** 源表头文本 -> 目标字段 key */
  columnMapping: Record<string, string>;
  warnings?: string[];
}

export type AiHeaderMapper = (input: AiHeaderMapperInput) => Promise<AiHeaderMapperResult>;

export interface ImportTabularOptions {
  columns: readonly TabularColumnDef[];
  enginePolicy?: EnginePolicy;
  aiHeaderMapper?: AiHeaderMapper;
  limits?: XlsxGuardLimits;
  /** 可选阶段进度回调（可直接接入 LongJobReporter） */
  onProgress?: SpreadsheetProgressReporter;
  /** 可选：判定某行是否视为空行跳过 */
  skipRow?: (mappedRaw: Record<string, string>) => boolean;
}

/**
 * 统一二维表导入流水线（DOC-10-COMMON-CAPABILITIES §4.2–4.5）：
 * - 安全防护 → 结构探针 → 策略裁决；
 * - Tier 2a（DUCKDB）：按声明式列定义直接用 DuckDB 读取并逐行 Zod 校验；
 * - Tier 2b（AI_HEADER_MAP_DUCKDB）：仅将表头与前 5 行样例交给 AI 做列映射，再由 DuckDB 跑全表清洗校验；
 * - 统一产出 `ImportPreview<T>`，绝不静默写主库。
 */
export async function importTabularWorkbook<T extends Record<string, unknown>>(
  buffer: Buffer,
  opts: ImportTabularOptions,
): Promise<ImportPreview<T>> {
  opts.onProgress?.('GUARDING', '正在校验工作簿安全与结构');
  const wb = await loadXlsxWorkbook(buffer, opts.limits);
  opts.onProgress?.('PROFILING', '正在分析表头并选择解析引擎');
  const profile = profileWorkbook(wb, { columns: opts.columns });
  const decision = decideEngine(profile, opts.enginePolicy ?? 'AUTO');

  if (decision.blockedReason) {
    throw new SpreadsheetValidationError(decision.blockedReason);
  }
  if (decision.engine === 'SELF_DESCRIBING_META') {
    throw new SpreadsheetValidationError('当前文件为自描述回传表，请使用对应元数据读回入口');
  }
  if (decision.engine === 'AI_SEMANTIC') {
    throw new SpreadsheetValidationError(
      `当前文件包含复杂合并或批注结构（${decision.reason}），请使用复杂语义表解析入口`,
    );
  }

  const sheetName = profile.primarySheetName ?? '';
  if (!sheetName || profile.rowCount === 0 || profile.headerRowNo === null) {
    return {
      engine: 'DUCKDB',
      reason: decision.reason,
      requiresConfirmation: false,
      sheetName,
      totalRows: 0,
      columnMapping: {},
      validRows: [],
      errors: [],
      warnings: [],
    };
  }

  opts.onProgress?.('PARSING', `正在通过 DuckDB 读取工作表「${sheetName}」`);
  const duckData = await readXlsxRowsWithDuckDb(buffer, {
    sheetName,
    headerRowNo: profile.headerRowNo,
    endRow: profile.rowCount,
    endCol: profile.columnCount,
    limits: opts.limits,
  });

  const warnings: string[] = [];
  let columnMapping: Record<string, string> = { ...profile.columnMatch?.columnMapping };

  if (decision.engine === 'AI_HEADER_MAP_DUCKDB') {
    if (!opts.aiHeaderMapper) {
      throw new SpreadsheetValidationError(
        `表头与标准列未完全匹配，且当前未配置 AI 表头映射能力（${decision.reason}）`,
      );
    }
    opts.onProgress?.('AI_MAPPING', '正在通过 AI 推断表头映射');
    const validKeys = new Set(opts.columns.map((c) => c.key));
    const aiRes = await opts.aiHeaderMapper({
      headers: duckData.headers,
      sampleRows: duckData.rows.slice(0, 5).map((r) => r.cells),
      columns: opts.columns.map((c) => ({
        key: c.key,
        label: c.label,
        aliases: c.aliases,
        required: c.required,
      })),
    });
    const sanitized: Record<string, string> = {};
    for (const [src, target] of Object.entries(aiRes.columnMapping)) {
      if (validKeys.has(target) && duckData.headers.includes(src)) {
        sanitized[src] = target;
      }
    }
    columnMapping = sanitized;
    warnings.push(...(aiRes.warnings ?? ['已通过 AI 推断表头映射，请核对预览结果后确认入库']));
  }

  // 构建目标字段 -> 源列名反查表
  const sourceByKey = new Map<string, string>();
  for (const [src, key] of Object.entries(columnMapping)) {
    if (!sourceByKey.has(key)) sourceByKey.set(key, src);
  }

  opts.onProgress?.('VALIDATING', `正在逐行校验 ${duckData.rows.length} 条记录`);
  const validRows: Array<{ rowNo: number; data: T }> = [];
  const errors: ImportRowError[] = [];

  for (const row of duckData.rows) {
    const mappedRaw: Record<string, string> = {};
    for (const col of opts.columns) {
      const src = sourceByKey.get(col.key);
      mappedRaw[col.key] = src ? (row.cells[src] ?? '') : '';
    }
    if (opts.skipRow?.(mappedRaw)) continue;

    const record: Record<string, unknown> = {};
    let rowHasError = false;

    for (const col of opts.columns) {
      const rawVal = mappedRaw[col.key] ?? '';
      if (col.required && rawVal === '') {
        errors.push({
          rowNo: row.rowNo,
          column: col.label,
          code: 'REQUIRED_MISSING',
          message: `缺少必填列「${col.label}」`,
        });
        rowHasError = true;
        continue;
      }
      const parsed = col.schema.safeParse(rawVal);
      if (!parsed.success) {
        errors.push({
          rowNo: row.rowNo,
          column: col.label,
          code: 'TYPE_INVALID',
          message: parsed.error.issues[0]?.message ?? `列「${col.label}」格式无效`,
        });
        rowHasError = true;
        continue;
      }
      record[col.key] = parsed.data;
    }

    if (!rowHasError) {
      validRows.push({ rowNo: row.rowNo, data: record as T });
    }
  }

  return {
    engine: decision.engine,
    reason: decision.reason,
    requiresConfirmation: decision.requiresConfirmation,
    sheetName,
    totalRows: duckData.rows.length,
    columnMapping,
    validRows,
    errors,
    warnings,
  };
}
