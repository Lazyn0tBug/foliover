// 读取上传的 .xlsx 之前的 zip 炸弹与工作表行列上限防护（DOC-10-COMMON-CAPABILITIES §4.1）。
import ExcelJS from 'exceljs';
import { SpreadsheetValidationError } from './types.ts';

const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;

export const XLSX_LIMITS = {
  maxUncompressedBytes: MAX_UNCOMPRESSED_BYTES,
  maxEntries: 2000,
  maxSheets: 30,
  maxRows: 5000,
  maxColumns: 200,
} as const;

export interface XlsxGuardLimits {
  maxUncompressedBytes?: number;
  maxEntries?: number;
  maxSheets?: number;
  maxRows?: number;
  maxColumns?: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_ENTRY_SIGNATURE = 0x02014b50;
const ZIP64_MARK = 0xffffffff;

function invalid(message: string): SpreadsheetValidationError {
  return new SpreadsheetValidationError(message);
}

/**
 * 只读 zip 中央目录，统计文件个数与解压后总大小，不解压内容；
 * 拦截非 zip、目录越界、zip64 与压缩炸弹。
 */
export function inspectZipDirectory(
  buffer: Buffer,
  limits: Pick<XlsxGuardLimits, 'maxEntries' | 'maxUncompressedBytes'> = {},
): { entries: number; uncompressedBytes: number } {
  const maxEntries = limits.maxEntries ?? XLSX_LIMITS.maxEntries;
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw invalid('文件不是有效的 .xlsx 工作簿');
  }
  const searchFrom = Math.max(0, buffer.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= searchFrom; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw invalid('文件不是有效的 .xlsx 工作簿（结构不完整）');

  const entries = buffer.readUInt16LE(eocd + 10);
  const dirSize = buffer.readUInt32LE(eocd + 12);
  const dirOffset = buffer.readUInt32LE(eocd + 16);
  if (entries === 0xffff || dirSize === ZIP64_MARK || dirOffset === ZIP64_MARK) {
    throw invalid('不支持超大 Excel 文件（zip64 格式）');
  }
  if (dirOffset + dirSize > eocd) throw invalid('文件不是有效的 .xlsx 工作簿（目录越界）');
  if (entries > maxEntries) {
    throw invalid(`Excel 文件内部结构过多（${entries} 个部件），请删除无关内容后再上传`);
  }

  let pos = dirOffset;
  let uncompressedBytes = 0;
  for (let n = 0; n < entries; n++) {
    if (pos + 46 > eocd || buffer.readUInt32LE(pos) !== CENTRAL_ENTRY_SIGNATURE) {
      throw invalid('文件不是有效的 .xlsx 工作簿（目录损坏）');
    }
    const size = buffer.readUInt32LE(pos + 24);
    if (size === ZIP64_MARK) throw invalid('不支持超大 Excel 文件（zip64 格式）');
    uncompressedBytes += size;
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    pos += 46 + nameLen + extraLen + commentLen;
  }

  const maxBytes = limits.maxUncompressedBytes ?? XLSX_LIMITS.maxUncompressedBytes;
  if (uncompressedBytes > maxBytes) {
    throw invalid(
      `Excel 文件解压后过大（约 ${Math.ceil(uncompressedBytes / 1024 / 1024)} MB，上限 ${
        maxBytes / 1024 / 1024
      } MB）`,
    );
  }
  return { entries, uncompressedBytes };
}

/**
 * 安全载入 .xlsx 工作簿（解压前检查 zip 目录，解压后检查工作表数与行列数）。
 */
export async function loadXlsxWorkbook(
  buffer: Buffer,
  limits: XlsxGuardLimits = {},
): Promise<ExcelJS.Workbook> {
  inspectZipDirectory(buffer, limits);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw invalid('文件不是有效的 .xlsx 工作簿，请用 Excel 另存为 .xlsx 后再上传');
  }
  const maxSheets = limits.maxSheets ?? XLSX_LIMITS.maxSheets;
  const maxRows = limits.maxRows ?? XLSX_LIMITS.maxRows;
  const maxColumns = limits.maxColumns ?? XLSX_LIMITS.maxColumns;
  if (wb.worksheets.length > maxSheets) {
    throw invalid(`工作表过多（${wb.worksheets.length} 张，上限 ${maxSheets} 张）`);
  }
  for (const ws of wb.worksheets) {
    if (ws.rowCount > maxRows) {
      throw invalid(`工作表「${ws.name}」行数过多（${ws.rowCount} 行，上限 ${maxRows} 行）`);
    }
    if (ws.columnCount > maxColumns) {
      throw invalid(`工作表「${ws.name}」列数过多（${ws.columnCount} 列，上限 ${maxColumns} 列）`);
    }
  }
  return wb;
}
