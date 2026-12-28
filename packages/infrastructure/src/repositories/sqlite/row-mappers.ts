import { sqliteTimeToIso } from '../../../../db/src/pg/converters.ts';
import { parseJsonColumn } from '../json-column.ts';
import { createRowMappers, type RowCodec } from '../row-mappers.ts';

/** SQLite：时间列是不带时区的 UTC 文本，经 sqliteTimeToIso 转成 ISO；JSON 列是 TEXT，解析失败记 warn 并退回默认值。 */
export const sqliteRowCodec: RowCodec = {
  time: (raw) => sqliteTimeToIso(raw as string | null | undefined),
  timeRequired: (raw) => sqliteTimeToIso(raw as string),
  json: (column, raw, fallback) => parseJsonColumn(column, raw, fallback),
};

export const {
  mapUserRow,
  mapModelRow,
  mapStageRow,
  mapProjectRow,
  mapProjectSetRow,
  mapReviewKindRow,
  mapActivityRow,
  mapReviewRow,
  mapTaskRow,
  mapRubricModelRow,
  mapRubricBaselineRow,
  mapRubricBaselineSummaryRow,
  mapReviewSpecRow,
  mapExecutionSummaryRow,
  mapExecutionRow,
  mapAssignmentRow,
  mapSubmissionRow,
  mapObjectiveRow,
} = createRowMappers(sqliteRowCodec);
