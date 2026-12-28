/**
 * 批量导入人员的 Excel：第 1 个工作表从第 2 行起逐行读取账号、姓名、工号、部门、行业、是否领导、是否专家与初始密码。
 * 业务管理员角色由系统管理员授权，不经导入设置。
 */
import { loadXlsxWorkbook } from './xlsx-guard.ts';
import { cellText } from './cell-text.ts';

export interface ImportedUserRow {
  rowNo: number;
  username: string;
  displayName: string;
  empNo?: string;
  deptCode: string;
  industryCode: string;
  isLeader: boolean;
  isExpert: boolean;
  initPassword: string;
}

/**
 * 解析人员批量导入表（只支持 .xlsx，取第一张工作表，第 1 行为表头）。
 * 不再支持 .csv：原来按逗号切分，带逗号或引号的字段、Excel 另存的 GBK 编码都会读错，
 * 而且没有任何提示；.xlsx 由 ExcelJS 解析，没有这些问题。
 */
export async function parseUserImportFile(buffer: Buffer): Promise<ImportedUserRow[]> {
  const rows: ImportedUserRow[] = [];
  const wb = await loadXlsxWorkbook(buffer);
  const ws = wb.worksheets[0];
  if (!ws) return rows;
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const username = cellText(row.getCell(1).value);
    if (!username) continue;
    rows.push({
      rowNo: r,
      username,
      displayName: cellText(row.getCell(2).value),
      empNo: cellText(row.getCell(3).value) || undefined,
      deptCode: cellText(row.getCell(4).value),
      industryCode: cellText(row.getCell(5).value),
      isLeader: isYes(cellText(row.getCell(6).value)),
      isExpert: isYes(cellText(row.getCell(7).value)),
      initPassword: cellText(row.getCell(8).value) || 'Foliover@2026',
    });
  }
  return rows;
}

/** 「是」「1」「true」为是，其余为否 */
function isYes(val: string): boolean {
  return ['1', 'true', '是'].includes(val.trim().toLowerCase());
}
