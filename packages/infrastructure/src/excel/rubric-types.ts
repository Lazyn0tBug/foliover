/**
 * 评分表抽取结果的类型：每一行的文字、批注与识别出的阈值，每个工作表的判定，以及整份文件的汇总。
 * AI 编译助手（packages/agent-harness）按这些类型读取抽取结果。
 */

/** 从表格文字里识别出的比较符（只用于导入时生成客观项公式的提示） */
export type CompareOperator = '>=' | '<=' | '>' | '<' | '==';

export interface ExcelExtractedRow {
  sheetName: string;
  rowNo: number;
  cells: string[];
  notes: string[];
  joinedText: string;
  signals: {
    hasPercent: boolean;
    hasOperator: boolean;
    hasVetoKeyword: boolean;
    hasPassFailKeyword: boolean;
    hasWeightKeyword: boolean;
    hasTextKeyword: boolean;
    detectedOperator?: CompareOperator;
    detectedTargetValue?: number;
    detectedUnit?: string;
    detectedNumericValues: number[];
  };
}

export interface ExcelSheetSummary {
  sheetName: string;
  role: 'RUBRIC_DEFINITION' | 'SCORED_INSTANCE' | 'EXPERT_ROSTER' | 'OTHER';
  headerRowNo: number;
  dataRowCount: number;
  referencedBySheets: string[];
  rubricRichnessScore: number;
  selected: boolean;
  skipReason?: string;
}

export interface ExcelExtractedMatrix {
  sheetNames: string[];
  headersBySheet: Record<string, string[]>;
  rows: ExcelExtractedRow[];
  markdownSummary: string;
  totalNotesCount: number;
  hasMergedCells: boolean;
  sheetSummaries?: ExcelSheetSummary[];
  selectedSheetNames?: string[];
}
