/**
 * 检查领域模型（DOC-02 §4.4）：评价项、检查轮次、检查记录与成果核对条目。
 * 覆盖月报检查（MONTHLY）、初验测试（ACCEPTANCE_TEST）、成果检查（OUTCOME）；
 * 收入稽核（INCOME_AUDIT）为 CONFIRM 类任务，确认登记复用 Confirmation。
 */

export interface EvaluationItem {
  id: string;
  taskTemplateCode: string | null;
  taskId: string | null;
  code: string;
  name: string;
  options: string[];
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BulletinFileRef {
  fileName: string;
  storagePath: string;
  mimeType: string;
  fileSize: number;
  checksum: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface CheckRound {
  id: string;
  taskId: string;
  seq: number;
  /** 月报检查必填，格式 YYYY-MM；其他检查为空 */
  month: string | null;
  bulletinNote: string | null;
  bulletinFile: BulletinFileRef | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  openedBy: string;
  openedAt: string;
}

export interface OutcomeEntry {
  category: string;
  agreedCount: number;
  completedCount: number;
  note?: string | null;
}

export type CheckRecordStatus = 'PENDING' | 'EVALUATED';

export interface CheckRecord {
  id: string;
  roundId: string;
  taskId: string;
  projectId: string;
  /** 评价项编码 -> 取值 */
  results: Record<string, string>;
  /** 成果检查的约定成果条目 */
  outcomeEntries: OutcomeEntry[];
  note: string | null;
  status: CheckRecordStatus;
  evaluatedBy: string | null;
  evaluatedAt: string | null;
  updatedAt: string;
}
