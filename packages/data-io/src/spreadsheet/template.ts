import ExcelJS from 'exceljs';
import type { TabularColumnDef } from './types.ts';

export interface BuildTabularTemplateOptions {
  sheetName: string;
  columns: readonly TabularColumnDef[];
  /** 是否在表头下方写入 1 行示例数据（默认 true） */
  includeExampleRow?: boolean;
  /** 枚举下拉校验覆盖的行数（默认 200 行） */
  validationRowCount?: number;
}

/**
 * 同源导入模板生成器（DOC-10-COMMON-CAPABILITIES §4.5）：
 * 基于同一份 `TabularColumnDef` 生成标准 `.xlsx` 模板（冻结表头、必填星号、列宽、下拉枚举与示例行），
 * 保证导出模板与导入解析永不漂移。
 */
export async function buildTabularTemplate(opts: BuildTabularTemplateOptions): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(opts.sheetName, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  const headerLabels = opts.columns.map((c) => (c.required ? `${c.label}*` : c.label));
  const headerRow = ws.addRow(headerLabels);
  headerRow.font = { bold: true };
  headerRow.eachCell((cell, colNumber) => {
    const col = opts.columns[colNumber - 1];
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: col?.required ? 'FFFEF3C7' : 'FFF1F5F9' },
    };
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  if (opts.includeExampleRow !== false && opts.columns.some((c) => c.example !== undefined)) {
    const exampleRow = ws.addRow(opts.columns.map((c) => c.example ?? ''));
    exampleRow.font = { color: { argb: 'FF64748B' } };
  }

  const validationRows = opts.validationRowCount ?? 200;
  opts.columns.forEach((col, idx) => {
    const colIndex = idx + 1;
    const width = Math.max(col.label.length * 2 + 4, (col.example?.length ?? 0) + 4, 14);
    ws.getColumn(colIndex).width = Math.min(width, 40);

    if (col.enumValues && col.enumValues.length > 0) {
      const formula = `"${col.enumValues.map((v) => v.replaceAll('"', '""')).join(',')}"`;
      for (let r = 2; r <= validationRows + 1; r++) {
        ws.getCell(r, colIndex).dataValidation = {
          type: 'list',
          allowBlank: !col.required,
          formulae: [formula],
        };
      }
    }
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}
