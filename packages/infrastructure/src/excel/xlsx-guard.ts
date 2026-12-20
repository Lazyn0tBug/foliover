// 读取上传的 .xlsx 之前的防护。.xlsx 是 zip 包，ExcelJS 会把整个包解压进内存，
// 一个几 MB 的「压缩炸弹」可以解压成几 GB；工作表的行列数和合并单元格范围也来自文件本身，
// 不加限制时一个 A1:XFD1048576 的合并区域就要循环上百亿次。这里在解压前后各把一道关。
import ExcelJS from 'exceljs';
import { DomainError } from '../../../domain/src/common/errors.ts';

/** 解压后总大小上限（200 MB），防止压缩炸弹。 */
const MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024;

export const XLSX_LIMITS = {
  /** 包内所有文件解压后的总大小。 */
  maxUncompressedBytes: MAX_UNCOMPRESSED_BYTES,
  /** 包内文件个数（每个工作表、样式、批注都是一个文件）。 */
  maxEntries: 2000,
  maxSheets: 30,
  /** 每个工作表的行数与列数（按 ExcelJS 报告的已用范围）。 */
  maxRows: 5000,
  maxColumns: 200,
} as const;

function invalid(message: string): DomainError {
  return new DomainError('VALIDATION_ERROR', message);
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_ENTRY_SIGNATURE = 0x02014b50;
const ZIP64_MARK = 0xffffffff;

/**
 * 只读 zip 的中央目录，统计文件个数与解压后总大小，不解压任何内容。
 * 结构不对（不是 zip、目录越界）或使用 zip64（单个文件 ≥ 4 GB，正常的评分表不会用到）一律拒绝。
 */
export function inspectZipDirectory(buffer: Buffer): {
  entries: number;
  uncompressedBytes: number;
} {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw invalid('文件不是有效的 .xlsx 工作簿');
  }
  // 中央目录结束记录在文件末尾，后面最多跟 65535 字节的注释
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
  if (entries > XLSX_LIMITS.maxEntries) {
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
  return { entries, uncompressedBytes };
}

/**
 * 安全地载入上传的 .xlsx：先查 zip 目录（解压后不超过上限），再交给 ExcelJS，
 * 载入失败统一转成「不是有效的 .xlsx」，最后检查工作表数量与每张表的行列数。
 */
export async function loadXlsxWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const { uncompressedBytes } = inspectZipDirectory(buffer);
  if (uncompressedBytes > XLSX_LIMITS.maxUncompressedBytes) {
    throw invalid(
      `Excel 文件解压后过大（约 ${Math.ceil(uncompressedBytes / 1024 / 1024)} MB，上限 ${
        XLSX_LIMITS.maxUncompressedBytes / 1024 / 1024
      } MB）`,
    );
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw invalid('文件不是有效的 .xlsx 工作簿，请用 Excel 另存为 .xlsx 后再上传');
  }
  if (wb.worksheets.length > XLSX_LIMITS.maxSheets) {
    throw invalid(`工作表过多（${wb.worksheets.length} 张，上限 ${XLSX_LIMITS.maxSheets} 张）`);
  }
  for (const ws of wb.worksheets) {
    if (ws.rowCount > XLSX_LIMITS.maxRows) {
      throw invalid(
        `工作表「${ws.name}」行数过多（${ws.rowCount} 行，上限 ${XLSX_LIMITS.maxRows} 行）`,
      );
    }
    if (ws.columnCount > XLSX_LIMITS.maxColumns) {
      throw invalid(
        `工作表「${ws.name}」列数过多（${ws.columnCount} 列，上限 ${XLSX_LIMITS.maxColumns} 列）`,
      );
    }
  }
  return wb;
}
