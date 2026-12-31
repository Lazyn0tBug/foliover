/**
 * 批量导入人员的 Excel：基于 packages/data-io/spreadsheet 声明式列定义与 DuckDB 引擎读取，
 * 同时兼容历史无表头/位置列测试表（按 1~8 列顺序兜底）。
 * 业务管理员角色由系统管理员授权，不经导入设置。
 */
import { z } from 'zod';
import {
  SpreadsheetValidationError,
  buildTabularTemplate,
  importTabularWorkbook,
  type AiHeaderMapper,
  type EnginePolicy,
  type ImportPreview,
  type TabularColumnDef,
} from '../../../data-io/src/spreadsheet/index.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { cellText } from './cell-text.ts';
import { loadXlsxWorkbook } from './xlsx-guard.ts';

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

/** 「是」「1」「true」为是，其余为否 */
function isYes(val: string): boolean {
  return ['1', 'true', '是'].includes(val.trim().toLowerCase());
}

const yesNoSchema = z.string().transform((v) => isYes(v));

export const USER_IMPORT_COLUMNS: readonly TabularColumnDef[] = [
  {
    key: 'username',
    label: '账号',
    aliases: ['用户名', '登录名', 'username'],
    required: true,
    example: 'zhang_san',
    schema: z.string().trim().min(1, '账号不能为空'),
  },
  {
    key: 'displayName',
    label: '姓名',
    aliases: ['名称', 'display_name', 'displayName'],
    required: false,
    example: '张三',
    schema: z.string().trim(),
  },
  {
    key: 'empNo',
    label: '工号',
    aliases: ['员工编号', 'emp_no', 'empNo'],
    required: false,
    example: 'E001',
    schema: z
      .string()
      .trim()
      .transform((v) => v || undefined),
  },
  {
    key: 'deptCode',
    label: '部门',
    aliases: ['部门编码', 'dept_code', 'deptCode'],
    required: false,
    example: 'RD_CORE',
    schema: z.string().trim(),
  },
  {
    key: 'industryCode',
    label: '行业',
    aliases: ['所属行业', '行业编码', 'industry_code', 'industryCode'],
    required: false,
    example: 'FINTECH',
    schema: z.string().trim(),
  },
  {
    key: 'isLeader',
    label: '是否领导',
    aliases: ['领导', 'is_leader', 'isLeader'],
    required: false,
    example: '否',
    enumValues: ['是', '否'],
    schema: yesNoSchema,
  },
  {
    key: 'isExpert',
    label: '是否专家',
    aliases: ['专家', 'is_expert', 'isExpert'],
    required: false,
    example: '是',
    enumValues: ['是', '否'],
    schema: yesNoSchema,
  },
  {
    key: 'initPassword',
    label: '初始密码',
    aliases: ['密码', 'password', 'init_password', 'initPassword'],
    required: false,
    example: 'Foliover@2026',
    schema: z
      .string()
      .trim()
      .transform((v) => v || 'Foliover@2026'),
  },
];

/** 同源生成标准人员导入 `.xlsx` 模板 */
export function buildUserImportTemplate(): Promise<Buffer> {
  return buildTabularTemplate({
    sheetName: '人员导入',
    columns: USER_IMPORT_COLUMNS,
  });
}

/** 预览解析人员导入表（返回统一 ImportPreview，支持 DuckDB 与 AI 表头映射混合模式） */
export async function previewUserImportFile(
  buffer: Buffer,
  opts: { enginePolicy?: EnginePolicy; aiHeaderMapper?: AiHeaderMapper } = {},
): Promise<ImportPreview<Omit<ImportedUserRow, 'rowNo'>>> {
  try {
    return await importTabularWorkbook<Omit<ImportedUserRow, 'rowNo'>>(buffer, {
      columns: USER_IMPORT_COLUMNS,
      enginePolicy: opts.enginePolicy ?? 'DETERMINISTIC_ONLY',
      aiHeaderMapper: opts.aiHeaderMapper,
      skipRow: (raw) => !raw.username,
    });
  } catch (err) {
    if (err instanceof SpreadsheetValidationError) {
      throw new DomainError('VALIDATION_ERROR', err.message);
    }
    throw err;
  }
}

/**
 * 解析人员批量导入表：优先走 DuckDB + 声明式列定义（自动识别表头与别名）；
 * 若遇到自定义表头或无匹配表头，回退按 1~8 列位置读取，保持历史模板零回归。
 */
export async function parseUserImportFile(buffer: Buffer): Promise<ImportedUserRow[]> {
  try {
    const preview = await previewUserImportFile(buffer, { enginePolicy: 'DETERMINISTIC_ONLY' });
    return preview.validRows.map(({ rowNo, data }) => ({
      rowNo,
      username: data.username,
      displayName: data.displayName,
      empNo: data.empNo,
      deptCode: data.deptCode,
      industryCode: data.industryCode,
      isLeader: data.isLeader,
      isExpert: data.isExpert,
      initPassword: data.initPassword,
    }));
  } catch (err) {
    // 仅表头不匹配时回退位置列解析；文件损坏、超限或非预期异常直接向上抛出
    const isHeaderMismatch =
      err instanceof DomainError &&
      (err.message.includes('锁定确定性引擎') || err.message.includes('表头与标准列未完全匹配'));
    if (!isHeaderMismatch) {
      throw err;
    }
  }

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
