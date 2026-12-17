/**
 * 把单元格的值与批注转成纯文本（富文本、公式结果、超链接、日期等），评分表抽取、用户导入与导出共用。
 */
import type ExcelJS from 'exceljs';

export function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim();
  }
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((t) => t.text ?? '')
        .join('')
        .trim();
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('result' in value && value.result !== undefined) {
      const res = value.result;
      if (res === null || res === undefined) return '';
      if (typeof res === 'object') {
        if (res instanceof Date) return res.toISOString().slice(0, 10);
        // Formula error objects like { error: '#REF!' } or { error: '#DIV/0!' }
        return '';
      }
      return String(res).trim();
    }
  }
  return '';
}

export function extractCellNote(note: string | ExcelJS.Comment | undefined): string {
  if (!note) return '';
  if (typeof note === 'string') return note.trim();
  if (Array.isArray(note.texts)) {
    return note.texts
      .map((t) => t.text ?? '')
      .join('')
      .trim();
  }
  return '';
}
