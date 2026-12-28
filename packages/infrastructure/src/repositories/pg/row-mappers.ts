import { toIsoString, toIsoStringRequired } from '../../../../db/src/pg/converters.ts';
import { readJsonbColumn } from '../json-column.ts';
import { createRowMappers, type RowCodec } from '../row-mappers.ts';

/** PostgreSQL：时间列由驱动读成 Date；jsonb 已由驱动解析，不再 JSON.parse。 */
export const pgRowCodec: RowCodec = {
  time: (raw) => toIsoString(raw),
  timeRequired: (raw) => toIsoStringRequired(raw),
  json: (_column, raw, fallback) => readJsonbColumn(raw, fallback),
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
} = createRowMappers(pgRowCodec);
