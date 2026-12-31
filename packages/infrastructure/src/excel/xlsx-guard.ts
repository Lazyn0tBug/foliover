import type ExcelJS from 'exceljs';
import {
  SpreadsheetValidationError,
  XLSX_LIMITS,
  inspectZipDirectory as inspectZipCore,
  loadXlsxWorkbook as loadXlsxCore,
  type XlsxGuardLimits,
} from '../../../data-io/src/spreadsheet/index.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';

export { XLSX_LIMITS, type XlsxGuardLimits };

function rethrowAsDomain(err: unknown): never {
  if (err instanceof SpreadsheetValidationError) {
    throw new DomainError('VALIDATION_ERROR', err.message);
  }
  throw err;
}

export function inspectZipDirectory(buffer: Buffer): {
  entries: number;
  uncompressedBytes: number;
} {
  try {
    return inspectZipCore(buffer);
  } catch (err) {
    rethrowAsDomain(err);
  }
}

export async function loadXlsxWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  try {
    return await loadXlsxCore(buffer);
  } catch (err) {
    rethrowAsDomain(err);
  }
}
