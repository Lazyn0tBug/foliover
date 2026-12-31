import { describe, expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {
  buildTabularTemplate,
  exportRowsViaDuckDb,
  importTabularWorkbook,
  readXlsxRowsWithDuckDb,
  type TabularColumnDef,
} from '../src/spreadsheet/index.ts';

const COLUMNS: readonly TabularColumnDef[] = [
  {
    key: 'code',
    label: '编号',
    aliases: ['项目编号'],
    required: true,
    example: '00123',
    schema: z.string().trim().min(1),
  },
  {
    key: 'name',
    label: '名称',
    required: true,
    example: '示例项',
    schema: z.string().trim().min(1),
  },
  {
    key: 'amount',
    label: '金额',
    required: false,
    example: '100',
    schema: z
      .string()
      .trim()
      .transform((v) => (v === '' ? 0 : Number(v)))
      .refine((n) => Number.isFinite(n) && n >= 0, '金额须为非负数字'),
  },
];

async function makeWorkbookBuffer(rows: unknown[][], sheetName = '数据'): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('data-io/spreadsheet DuckDB engine & hybrid importer', () => {
  test('readXlsxRowsWithDuckDb preserves leading zeros and exact 1-based row numbers', async () => {
    const buf = await makeWorkbookBuffer([
      ['编号', '名称', '金额'],
      ['00123', '项目甲', '250.5'],
      ['', '', ''],
      ['00456', '项目乙', '0'],
    ]);

    const res = await readXlsxRowsWithDuckDb(buf, { sheetName: '数据' });
    expect(res.headers).toEqual(['编号', '名称', '金额']);
    expect(res.rows).toEqual([
      { rowNo: 2, cells: { 编号: '00123', 名称: '项目甲', 金额: '250.5' } },
      { rowNo: 4, cells: { 编号: '00456', 名称: '项目乙', 金额: '0' } },
    ]);
  });

  test('importTabularWorkbook Tier 2a (DUCKDB) validates rows and reports exact row/column errors', async () => {
    const buf = await makeWorkbookBuffer([
      ['项目编号*', '名称（必填）', '金额'],
      ['P-01', '核心平台', '120'],
      ['', '缺编号行', '50'],
      ['P-03', '坏金额行', 'not-a-number'],
    ]);

    const preview = await importTabularWorkbook<{ code: string; name: string; amount: number }>(
      buf,
      { columns: COLUMNS },
    );

    expect(preview.engine).toBe('DUCKDB');
    expect(preview.requiresConfirmation).toBe(false);
    expect(preview.totalRows).toBe(3);
    expect(preview.validRows).toEqual([
      { rowNo: 2, data: { code: 'P-01', name: '核心平台', amount: 120 } },
    ]);
    expect(preview.errors).toEqual([
      { rowNo: 3, column: '编号', code: 'REQUIRED_MISSING', message: '缺少必填列「编号」' },
      { rowNo: 4, column: '金额', code: 'TYPE_INVALID', message: '金额须为非负数字' },
    ]);
  });

  test('importTabularWorkbook Tier 2b (AI_HEADER_MAP_DUCKDB) maps headers with AI then runs full dataset in DuckDB', async () => {
    const buf = await makeWorkbookBuffer([
      ['外部单号', '任务标题', '预算额'],
      ['EXT-1', '研发一期', '88'],
      ['EXT-2', '研发二期', '99'],
    ]);

    let receivedSamples = 0;
    const preview = await importTabularWorkbook<{ code: string; name: string; amount: number }>(
      buf,
      {
        columns: COLUMNS,
        aiHeaderMapper: async ({ headers, sampleRows }) => {
          receivedSamples = sampleRows.length;
          expect(headers).toEqual(['外部单号', '任务标题', '预算额']);
          return {
            columnMapping: { 外部单号: 'code', 任务标题: 'name', 预算额: 'amount' },
            warnings: ['AI 已将「外部单号/任务标题/预算额」映射至标准列'],
          };
        },
      },
    );

    expect(receivedSamples).toBe(2);
    expect(preview.engine).toBe('AI_HEADER_MAP_DUCKDB');
    expect(preview.requiresConfirmation).toBe(true);
    expect(preview.warnings).toEqual(['AI 已将「外部单号/任务标题/预算额」映射至标准列']);
    expect(preview.errors).toEqual([]);
    expect(preview.validRows).toEqual([
      { rowNo: 2, data: { code: 'EXT-1', name: '研发一期', amount: 88 } },
      { rowNo: 3, data: { code: 'EXT-2', name: '研发二期', amount: 99 } },
    ]);
  });

  test('exportRowsViaDuckDb exports xlsx that DuckDB reads back cleanly', async () => {
    const out = await exportRowsViaDuckDb(
      [
        { 编号: '001', 名称: '能力A' },
        { 编号: '002', 名称: '能力B' },
      ],
      ['编号', '名称'],
    );
    const back = await readXlsxRowsWithDuckDb(out);
    expect(back.headers).toEqual(['编号', '名称']);
    expect(back.rows.map((r) => r.cells)).toEqual([
      { 编号: '001', 名称: '能力A' },
      { 编号: '002', 名称: '能力B' },
    ]);
  });

  test('importTabularWorkbook handles title banner on row 1 (headerRowNo > 1) without OOM', async () => {
    const buf = await makeWorkbookBuffer([
      ['2026 年度项目台账'],
      ['编号', '名称', '金额'],
      ['P-10', '标题下方第一行', '66'],
      ['P-11', '标题下方第二行', '77'],
    ]);

    const preview = await importTabularWorkbook<{ code: string; name: string; amount: number }>(
      buf,
      { columns: COLUMNS },
    );
    expect(preview.engine).toBe('DUCKDB');
    expect(preview.errors).toEqual([]);
    expect(preview.validRows).toEqual([
      { rowNo: 3, data: { code: 'P-10', name: '标题下方第一行', amount: 66 } },
      { rowNo: 4, data: { code: 'P-11', name: '标题下方第二行', amount: 77 } },
    ]);
  });

  test('buildTabularTemplate roundtrips directly through importTabularWorkbook', async () => {
    const tpl = await buildTabularTemplate({ sheetName: '模板', columns: COLUMNS });
    const preview = await importTabularWorkbook<{ code: string; name: string; amount: number }>(
      tpl,
      { columns: COLUMNS },
    );
    expect(preview.engine).toBe('DUCKDB');
    expect(preview.errors).toEqual([]);
    expect(preview.validRows).toEqual([
      { rowNo: 2, data: { code: '00123', name: '示例项', amount: 100 } },
    ]);
  });
});
