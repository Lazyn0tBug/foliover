import { describe, expect, test } from 'bun:test';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import {
  FOLIOVER_META_SHEET,
  SpreadsheetValidationError,
  buildTabularTemplate,
  decideEngine,
  inspectZipDirectory,
  loadXlsxWorkbook,
  matchTabularColumns,
  profileWorkbook,
  type TabularColumnDef,
} from '../src/spreadsheet/index.ts';

const SAMPLE_COLUMNS: readonly TabularColumnDef[] = [
  {
    key: 'username',
    label: '账号',
    aliases: ['工号', 'login'],
    required: true,
    example: 'zhang_san',
    schema: z.string().min(1),
  },
  {
    key: 'displayName',
    label: '姓名',
    aliases: ['名称'],
    required: true,
    example: '张三',
    schema: z.string().min(1),
  },
  {
    key: 'role',
    label: '角色',
    required: false,
    example: '专家',
    enumValues: ['业务管理员', '专家', '普通成员'],
    schema: z.string().optional(),
  },
];

describe('data-io/spreadsheet guard & template roundtrip', () => {
  test('buildTabularTemplate produces a valid xlsx that profiles as Tier 2a DUCKDB', async () => {
    const buf = await buildTabularTemplate({
      sheetName: '人员导入',
      columns: SAMPLE_COLUMNS,
    });
    const zipInfo = inspectZipDirectory(buf);
    expect(zipInfo.entries).toBeGreaterThan(0);
    expect(zipInfo.uncompressedBytes).toBeGreaterThan(0);

    const wb = await loadXlsxWorkbook(buf);
    const profile = profileWorkbook(wb, { columns: SAMPLE_COLUMNS });
    expect(profile.primarySheetName).toBe('人员导入');
    expect(profile.headerRowNo).toBe(1);
    expect(profile.mergedCellCount).toBe(0);
    expect(profile.noteCount).toBe(0);
    expect(profile.columnMatch).toEqual({
      columnMapping: { '账号*': 'username', '姓名*': 'displayName', 角色: 'role' },
      matchedCount: 3,
      requiredMatchedCount: 2,
      requiredTotal: 2,
      matchRatio: 1,
    });
    expect(profile.recommendedEngine).toBe('DUCKDB');
    expect(decideEngine(profile, 'AUTO')).toMatchObject({
      engine: 'DUCKDB',
      requiresConfirmation: false,
    });
  });

  test('guard rejects non-xlsx buffers with SpreadsheetValidationError', async () => {
    const bad = Buffer.from('not a zip file at all');
    expect(() => inspectZipDirectory(bad)).toThrow(SpreadsheetValidationError);
    await expect(loadXlsxWorkbook(bad)).rejects.toThrow(SpreadsheetValidationError);
  });
});

describe('data-io/spreadsheet profiler & 3-tier engine routing', () => {
  test('Tier 1: _foliover_meta routes to SELF_DESCRIBING_META', () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('打分表').addRow(['维度', '评估项', '张专家']);
    wb.addWorksheet(FOLIOVER_META_SHEET, { state: 'veryHidden' }).addRow(['META_VERSION', '1']);

    const profile = profileWorkbook(wb, { columns: SAMPLE_COLUMNS });
    expect(profile.hasMetaSheet).toBe(true);
    expect(profile.recommendedEngine).toBe('SELF_DESCRIBING_META');
    expect(decideEngine(profile, 'DETERMINISTIC_ONLY')).toMatchObject({
      engine: 'SELF_DESCRIBING_META',
      requiresConfirmation: false,
    });
  });

  test('Tier 2a: alias headers match and route to DUCKDB', () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['工号（必填）', '名称*', '部门']);
    ws.addRow(['u001', '李四', '研发一部']);

    const profile = profileWorkbook(wb, { columns: SAMPLE_COLUMNS });
    expect(profile.recommendedEngine).toBe('DUCKDB');
    expect(profile.columnMatch?.columnMapping).toEqual({
      '工号（必填）': 'username',
      '名称*': 'displayName',
    });
  });

  test('Tier 2b: flat table with unrecognized headers routes to AI_HEADER_MAP_DUCKDB', () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['员工编号ID', '真实名字', '岗位']);
    ws.addRow(['u002', '王五', '架构师']);

    const profile = profileWorkbook(wb, { columns: SAMPLE_COLUMNS });
    expect(profile.recommendedEngine).toBe('AI_HEADER_MAP_DUCKDB');

    const auto = decideEngine(profile, 'AUTO');
    expect(auto.engine).toBe('AI_HEADER_MAP_DUCKDB');
    expect(auto.requiresConfirmation).toBe(true);
    expect(auto.blockedReason).toBeUndefined();

    const strict = decideEngine(profile, 'DETERMINISTIC_ONLY');
    expect(strict.blockedReason).toBeDefined();
  });

  test('Tier 3: merged cells or cell notes route to AI_SEMANTIC', () => {
    const wbMerged = new ExcelJS.Workbook();
    const ws1 = wbMerged.addWorksheet('评分表');
    ws1.addRow(['一级维度', '一级维度', '分值']);
    ws1.mergeCells('A1:B1');
    const p1 = profileWorkbook(wbMerged);
    expect(p1.mergedCellCount).toBe(1);
    expect(p1.recommendedEngine).toBe('AI_SEMANTIC');

    const wbNote = new ExcelJS.Workbook();
    const ws2 = wbNote.addWorksheet('评分表');
    ws2.addRow(['指标', '满分']);
    ws2.getCell('B1').note = '超过上限按满分计';
    const p2 = profileWorkbook(wbNote);
    expect(p2.noteCount).toBe(1);
    expect(p2.recommendedEngine).toBe('AI_SEMANTIC');
    expect(decideEngine(p2, 'AI_REQUIRED_REVIEW').requiresConfirmation).toBe(true);
  });

  test('matchTabularColumns ignores duplicate column matches cleanly', () => {
    const match = matchTabularColumns(['账号', '工号', '姓名'], SAMPLE_COLUMNS);
    expect(match.matchedCount).toBe(2);
    expect(match.columnMapping).toEqual({ 账号: 'username', 姓名: 'displayName' });
  });
});
