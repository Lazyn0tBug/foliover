import { describe, expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {
  importTabularWorkbook,
  routeSemanticWorkbookImport,
  type TabularColumnDef,
} from '../src/spreadsheet/index.ts';

const COLS: readonly TabularColumnDef[] = [
  { key: 'code', label: '编号', required: true, schema: z.string().min(1) },
  { key: 'name', label: '名称', required: true, schema: z.string().min(1) },
];

describe('spreadsheet staged progress reporting for LongJob integration', () => {
  test('importTabularWorkbook emits GUARDING -> PROFILING -> PARSING -> VALIDATING stages', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('台账');
    ws.addRow(['编号', '名称']);
    ws.addRow(['A1', '测试项']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const stages: string[] = [];
    const preview = await importTabularWorkbook(buf, {
      columns: COLS,
      onProgress: (stage) => stages.push(stage),
    });

    expect(preview.validRows).toHaveLength(1);
    expect(stages).toEqual(['GUARDING', 'PROFILING', 'PARSING', 'VALIDATING']);
  });

  test('routeSemanticWorkbookImport emits GUARDING -> PROFILING -> AI_MAPPING and dynamic truncation warning', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('复杂表');
    ws.addRow(['A', 'B']);
    ws.addRow(['1', '2']);
    ws.addRow(['3', '4']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const stages: string[] = [];
    const res = await routeSemanticWorkbookImport(buf, {
      gridLimits: { maxRows: 2, maxCols: 2 },
      onProgress: (stage) => stages.push(stage),
      aiExtractor: async () => ({ data: { ok: true } }),
    });

    expect(stages).toEqual(['GUARDING', 'PROFILING', 'AI_MAPPING']);
    expect(res.warnings).toEqual([
      '原工作表超出单次语义抽取窗口，已截断前 2 行 × 2 列，请仔细核对',
    ]);
  });
});
