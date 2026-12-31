import { describe, expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import {
  FOLIOVER_META_SHEET,
  SpreadsheetValidationError,
  extractWorkbookGrid,
  routeSemanticWorkbookImport,
} from '../src/spreadsheet/index.ts';

async function toBuffer(wb: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('data-io/spreadsheet semantic router (Tier 1 & Tier 3)', () => {
  test('extractWorkbookGrid captures rows, merged ranges, and cell notes', () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('打分表');
    ws.addRow(['维度', '维度', '张专家']);
    ws.mergeCells('A1:B1');
    ws.addRow(['技术方案', '架构清晰度', '28']);
    ws.getCell('C2').note = '满分30分';

    const grid = extractWorkbookGrid(wb);
    expect(grid.sheetName).toBe('打分表');
    expect(grid.merges).toEqual(['A1:B1']);
    expect(grid.notes).toEqual([{ rowNo: 2, colNo: 3, note: '满分30分' }]);
    expect(grid.rows).toEqual([
      { rowNo: 1, cells: ['维度', '维度', '张专家'] },
      { rowNo: 2, cells: ['技术方案', '架构清晰度', '28'] },
    ]);
    expect(grid.truncated).toBe(false);
  });

  test('Tier 1: workbook with _foliover_meta routes deterministically without AI', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('打分表').addRow(['评估项', '张专家']);
    wb.addWorksheet(FOLIOVER_META_SHEET, { state: 'veryHidden' }).addRow(['EXECUTION_ID', 'e1']);

    const res = await routeSemanticWorkbookImport(await toBuffer(wb), {
      metaReader: () => ({ source: 'meta', count: 1 }),
    });
    expect(res.engine).toBe('SELF_DESCRIBING_META');
    expect(res.requiresConfirmation).toBe(false);
    expect(res.data).toEqual({ source: 'meta', count: 1 });
  });

  test('Tier 3: external freeform sheet without meta routes to AI_SEMANTIC with mandatory confirmation', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('外部评审表');
    ws.addRow(['评分维度', '评分维度', '王专家']);
    ws.mergeCells('A1:B1');
    ws.addRow(['质量', '测试覆盖', '90']);
    const buf = await toBuffer(wb);

    const res = await routeSemanticWorkbookImport(buf, {
      enginePolicy: 'AI_REQUIRED_REVIEW',
      aiExtractor: async ({ grid }) => {
        expect(grid.merges).toEqual(['A1:B1']);
        expect(grid.rows).toHaveLength(2);
        return {
          data: { parsed: true },
          warnings: ['AI 已识别外部打分表结构，请人工核对分数后确认'],
        };
      },
    });
    expect(res.engine).toBe('AI_SEMANTIC');
    expect(res.requiresConfirmation).toBe(true);
    expect(res.data).toEqual({ parsed: true });
    expect(res.warnings).toEqual(['AI 已识别外部打分表结构，请人工核对分数后确认']);

    await expect(
      routeSemanticWorkbookImport(buf, {
        enginePolicy: 'DETERMINISTIC_ONLY',
        aiExtractor: async () => ({ data: { parsed: true } }),
      }),
    ).rejects.toThrow(SpreadsheetValidationError);
  });
});
