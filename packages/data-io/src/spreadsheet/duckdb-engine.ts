import fs from 'node:fs/promises';
import os from 'node:os';
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';
import path from 'pathe';
import { XLSX_LIMITS, inspectZipDirectory, type XlsxGuardLimits } from './guard.ts';
import { SpreadsheetValidationError } from './types.ts';

export interface DuckDbReadXlsxOptions {
  sheetName?: string;
  /** 表头所在行号（1-based，默认 1） */
  headerRowNo?: number;
  /** 工作表实际最大行号（用于 `headerRowNo > 1` 时限定有界 range，避免 DuckDB 分配整张表） */
  endRow?: number;
  /** 工作表实际最大列号（1-based） */
  endCol?: number;
  limits?: XlsxGuardLimits;
}

export interface DuckDbRawRow {
  /** Excel 原始行号（1-based） */
  rowNo: number;
  /** 按表头列名映射的纯文本单元格值 */
  cells: Record<string, string>;
}

export interface DuckDbReadResult {
  headers: string[];
  rows: DuckDbRawRow[];
}

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function sqlIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function colToLetters(col: number): string {
  let n = Math.max(1, Math.floor(col));
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function safeClose(fn: (() => void) | undefined): void {
  if (!fn) return;
  try {
    fn();
  } catch {
    // 忽略关闭异常，保证后续临时目录清理执行
  }
}

async function ensureExcelExtension(conn: DuckDBConnection): Promise<void> {
  try {
    await conn.run('LOAD excel;');
  } catch {
    try {
      await conn.run('INSTALL excel; LOAD excel;');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SpreadsheetValidationError(`DuckDB excel 扩展不可用：${msg}`);
    }
  }
}

function toCellString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value).trim();
  }
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

/**
 * 通过原生 DuckDB (`read_xlsx`) 读取规整 `.xlsx` 工作表：
 * - 前置 zip 炸弹校验；
 * - 临时文件写入独立目录并在 `finally` 中立即清理；
 * - 使用 `all_varchar = true` 保留前导零与原始文本，交由上层 Zod Schema 统一强类型校验。
 */
export async function readXlsxRowsWithDuckDb(
  buffer: Buffer,
  opts: DuckDbReadXlsxOptions = {},
): Promise<DuckDbReadResult> {
  inspectZipDirectory(buffer, opts.limits);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'foliover-xlsx-'));
  const tmpFile = path.join(tmpDir, 'input.xlsx');
  let inst: DuckDBInstance | null = null;
  let conn: DuckDBConnection | null = null;

  try {
    await fs.writeFile(tmpFile, buffer);
    inst = await DuckDBInstance.create(':memory:');
    conn = await inst.connect();
    await ensureExcelExtension(conn);

    const headerRowNo = Math.max(1, opts.headerRowNo ?? 1);
    const args = ['header = true', 'all_varchar = true', 'stop_at_empty = false'];
    if (opts.sheetName) {
      args.push(`sheet = ${sqlString(opts.sheetName)}`);
    }
    if (headerRowNo > 1) {
      const maxCol = Math.min(
        Math.max(1, opts.endCol ?? XLSX_LIMITS.maxColumns),
        opts.limits?.maxColumns ?? XLSX_LIMITS.maxColumns,
      );
      const maxRow = Math.min(
        Math.max(headerRowNo, opts.endRow ?? XLSX_LIMITS.maxRows),
        opts.limits?.maxRows ?? XLSX_LIMITS.maxRows,
      );
      args.push(`range = ${sqlString(`A${headerRowNo}:${colToLetters(maxCol)}${maxRow}`)}`);
    }

    const sql = `SELECT * FROM read_xlsx(${sqlString(tmpFile)}, ${args.join(', ')})`;
    const reader = await conn.runAndReadAll(sql);
    const headers = reader.columnNames();
    const rawObjects = reader.getRowObjects();

    const rows: DuckDbRawRow[] = [];
    for (let i = 0; i < rawObjects.length; i++) {
      const obj = rawObjects[i]!;
      const cells: Record<string, string> = {};
      let hasNonEmpty = false;
      for (const h of headers) {
        const text = toCellString(obj[h]);
        cells[h] = text;
        if (text) hasNonEmpty = true;
      }
      if (!hasNonEmpty) continue;
      rows.push({
        rowNo: headerRowNo + 1 + i,
        cells,
      });
    }

    return { headers, rows };
  } catch (err) {
    if (err instanceof SpreadsheetValidationError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new SpreadsheetValidationError(`DuckDB 读取 Excel 失败：${msg}`);
  } finally {
    safeClose(() => conn?.closeSync());
    safeClose(() => inst?.closeSync());
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 通过 DuckDB `COPY ... TO ... (FORMAT xlsx)` 导出纯明细二维表，适合大批量数据导出。
 */
export async function exportRowsViaDuckDb(
  rows: ReadonlyArray<Record<string, unknown>>,
  columns?: readonly string[],
): Promise<Buffer> {
  const cols =
    columns && columns.length > 0 ? [...columns] : rows.length > 0 ? Object.keys(rows[0]!) : [];
  if (cols.length === 0) {
    throw new SpreadsheetValidationError('导出列不能为空');
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'foliover-xlsx-out-'));
  const outFile = path.join(tmpDir, 'output.xlsx');
  let inst: DuckDBInstance | null = null;
  let conn: DuckDBConnection | null = null;

  try {
    inst = await DuckDBInstance.create(':memory:');
    conn = await inst.connect();
    await ensureExcelExtension(conn);

    const colDefs = cols.map((c) => `${sqlIdent(c)} VARCHAR`).join(', ');
    await conn.run(`CREATE TABLE export_data (${colDefs});`);

    if (rows.length > 0) {
      const placeholders = cols.map(() => '?').join(', ');
      const stmt = await conn.prepare(`INSERT INTO export_data VALUES (${placeholders});`);
      try {
        for (const row of rows) {
          const values = cols.map((c) => {
            const v = row[c];
            return v === null || v === undefined ? null : String(v);
          });
          stmt.bind(values);
          await stmt.run();
        }
      } finally {
        safeClose(() => stmt.destroySync());
      }
    }

    await conn.run(`COPY export_data TO ${sqlString(outFile)} WITH (FORMAT xlsx, HEADER true);`);
    return await fs.readFile(outFile);
  } catch (err) {
    if (err instanceof SpreadsheetValidationError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new SpreadsheetValidationError(`DuckDB 导出 Excel 失败：${msg}`);
  } finally {
    safeClose(() => conn?.closeSync());
    safeClose(() => inst?.closeSync());
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
