/**
 * v7.2：客观数据（应完成、已完成或「/」）。
 *
 * - 只由业务管理员在筹备期（PREPARING 且未撤回）录入，逐行自动保存，半填的行也存；
 * - 已录完的行在保存时按当前快照的公式算出结果并存下，出分只抄录不重算；
 * - 开评前必须全部录完；开评后冻结，出分与撤回都不删除录入；
 * - 筹备期换评分模型、或新建执行节点带出上一节点的录入时，按新快照重算，不再适用的项清除。
 */
import {
  ObjectiveValueError,
  computeObjectiveValue,
  flattenItems,
  isObjectiveValueComplete,
  itemSource,
  objectiveNotApplicableScore,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type ObjectiveEntryItemDTO,
  type ObjectiveEntryViewDTO,
  type ObjectiveItemResultDTO,
  type ObjectiveValueDTO,
  type StoredObjectiveValueDTO,
} from '../../../../rubric-core/src/index.ts';
import { DomainError } from '../../common/errors.ts';
import type {
  ExecutionObjectiveRowInput,
  ExecutionObjectiveValue,
  ReviewExecution,
} from './types.ts';

/** 一次最多保存的项数（录入页逐行保存，整表保存也远小于此） */
const MAX_SAVE_ITEMS = 200;

function objectiveItems(schema: HybridRubricSchemaDTO) {
  return flattenItems(schema).filter(({ item }) => itemSource(item) === 'OBJECTIVE');
}

function objectiveItemMap(schema: HybridRubricSchemaDTO): Map<string, HybridRubricItemDTO> {
  return new Map(objectiveItems(schema).map(({ item }) => [item.itemId, item]));
}

function rowResult(v: ExecutionObjectiveValue): ObjectiveItemResultDTO | undefined {
  if (!isObjectiveValueComplete(v)) return undefined;
  const result: ObjectiveItemResultDTO = {};
  if (v.notApplicable) result.notApplicable = true;
  if (v.resultScore !== null) result.score = v.resultScore;
  if (v.resultPassed !== null) result.passed = v.resultPassed;
  return result;
}

/** 录入记录转成判定所需的客观数据（结果在保存时已算出，这里只抄录）。 */
export function toStoredObjectiveValues(
  values: ExecutionObjectiveValue[],
): StoredObjectiveValueDTO[] {
  return values.map((v) => {
    const out: StoredObjectiveValueDTO = {
      itemId: v.itemId,
      notApplicable: v.notApplicable,
      target: v.target,
      actual: v.actual,
      comment: v.comment,
    };
    const result = rowResult(v);
    if (result) out.result = result;
    return out;
  });
}

function toRow(
  stored: StoredObjectiveValueDTO,
  enteredBy: string,
  enteredAt?: string,
): ExecutionObjectiveRowInput {
  const row: ExecutionObjectiveRowInput = {
    itemId: stored.itemId,
    notApplicable: stored.notApplicable,
    target: stored.target,
    actual: stored.actual,
    resultScore: typeof stored.result?.score === 'number' ? stored.result.score : null,
    resultPassed: typeof stored.result?.passed === 'boolean' ? stored.result.passed : null,
    comment: stored.comment,
    enteredBy,
  };
  if (enteredAt) row.enteredAt = enteredAt;
  return row;
}

/** 当前快照里还没录完的客观项（按评分模型顺序） */
export function findIncompleteObjectiveItemIds(
  schema: HybridRubricSchemaDTO,
  values: ExecutionObjectiveValue[],
): string[] {
  const byId = new Map(values.map((v) => [v.itemId, v]));
  return objectiveItems(schema)
    .map(({ item }) => item.itemId)
    .filter((id) => {
      const v = byId.get(id);
      return !v || !isObjectiveValueComplete(v);
    });
}

/** 开评（或带出后直接开评）前：客观数据必须全部录完，否则 422 并列出未录完的项。 */
export function assertObjectiveDataComplete(
  schema: HybridRubricSchemaDTO,
  values: ExecutionObjectiveValue[],
): void {
  const missing = findIncompleteObjectiveItemIds(schema, values);
  if (missing.length === 0) return;
  const titles = objectiveItemMap(schema);
  const names = missing.map((id) => titles.get(id)?.title ?? id);
  throw new DomainError(
    'OBJECTIVE_DATA_INCOMPLETE',
    `客观数据尚未录完（${names.join('、')}），请在开评前录入应完成与已完成，或对可不适用的项填「/」`,
    422,
    { missingItemIds: missing },
  );
}

/** 客观数据只能在筹备期、未撤回的执行节点上修改。 */
export function assertObjectiveEditable(execution: ReviewExecution): void {
  if (execution.isRevoked || execution.lifecycleStatus !== 'PREPARING') {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '客观数据只能在筹备中的执行节点上录入；开评后已冻结，如需修改请撤回后重新发起',
    );
  }
}

/**
 * 校验一批录入并规划写库：整批校验，任一项不合法则整批不保存（400，details 指出评估项）。
 * 两个个数都空、未填「/」且没有说明的项删除。
 */
export function planObjectiveSave(params: {
  execution: ReviewExecution;
  values: unknown;
  actorId: string;
}): { upserts: ExecutionObjectiveRowInput[]; deleteItemIds: string[]; itemIds: string[] } {
  const { execution, values, actorId } = params;
  assertObjectiveEditable(execution);
  if (!Array.isArray(values) || values.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '请至少提交一项客观数据');
  }
  if (values.length > MAX_SAVE_ITEMS) {
    throw new DomainError('VALIDATION_ERROR', `一次最多保存 ${MAX_SAVE_ITEMS} 项客观数据`);
  }
  const items = objectiveItemMap(execution.rubricSnapshot);
  const details: Array<{ itemId: string; message: string }> = [];
  const seen = new Set<string>();
  const upserts: ExecutionObjectiveRowInput[] = [];
  const deleteItemIds: string[] = [];

  for (const raw of values) {
    const v = (raw ?? {}) as ObjectiveValueDTO;
    const itemId = typeof v.itemId === 'string' ? v.itemId : '';
    const item = items.get(itemId);
    if (!item) {
      details.push({ itemId, message: `「${itemId}」不是本次评分模型里的客观项` });
      continue;
    }
    if (seen.has(itemId)) {
      details.push({ itemId, message: `「${item.title}」重复提交` });
      continue;
    }
    seen.add(itemId);
    if (v.notApplicable !== undefined && typeof v.notApplicable !== 'boolean') {
      details.push({ itemId, message: `「${item.title}」的「/」标记格式不对` });
      continue;
    }
    try {
      const stored = computeObjectiveValue(item, { ...v, itemId });
      if (stored) upserts.push(toRow(stored, actorId));
      else deleteItemIds.push(itemId);
    } catch (e) {
      if (e instanceof ObjectiveValueError) {
        details.push({ itemId, message: e.message });
        continue;
      }
      throw e;
    }
  }
  if (details.length > 0) {
    throw new DomainError(
      'VALIDATION_ERROR',
      `客观数据有误：${details.map((d) => d.message).join('；')}`,
      400,
      details,
    );
  }
  return { upserts, deleteItemIds, itemIds: [...seen] };
}

/**
 * 按新快照重算已有录入（换评分模型、带出上一节点的录入时用）：
 * 新快照里不存在、不再是客观项、不再允许「/」却填了「/」或按新公式算不出的项清除；
 * 保留的项沿用原录入人与录入时间。
 */
export function recomputeObjectiveRows(
  schema: HybridRubricSchemaDTO,
  rows: ExecutionObjectiveValue[],
): { kept: ExecutionObjectiveRowInput[]; clearedItemIds: string[] } {
  const items = objectiveItemMap(schema);
  const kept: ExecutionObjectiveRowInput[] = [];
  const clearedItemIds: string[] = [];
  for (const r of rows) {
    const item = items.get(r.itemId);
    if (!item) {
      clearedItemIds.push(r.itemId);
      continue;
    }
    try {
      const stored = computeObjectiveValue(item, {
        itemId: r.itemId,
        notApplicable: r.notApplicable,
        target: r.target,
        actual: r.actual,
        comment: r.comment,
      });
      if (stored) kept.push(toRow(stored, r.enteredBy, r.enteredAt));
      else clearedItemIds.push(r.itemId);
    } catch (e) {
      if (e instanceof ObjectiveValueError) {
        clearedItemIds.push(r.itemId);
        continue;
      }
      throw e;
    }
  }
  return { kept, clearedItemIds };
}

/** 录入进度：客观项总数与已录完的项数 */
export function objectiveProgress(
  schema: HybridRubricSchemaDTO,
  values: ExecutionObjectiveValue[],
): { total: number; entered: number } {
  const total = objectiveItems(schema).length;
  return { total, entered: total - findIncompleteObjectiveItemIds(schema, values).length };
}

/** 录入页（及专家只读）视图：按评分模型顺序列出全部客观项与当前录入 */
export function buildObjectiveEntryView(params: {
  execution: ReviewExecution;
  values: ExecutionObjectiveValue[];
  editable: boolean;
}): ObjectiveEntryViewDTO {
  const { execution, values, editable } = params;
  const schema = execution.rubricSnapshot;
  const byId = new Map(values.map((v) => [v.itemId, v]));
  const items: ObjectiveEntryItemDTO[] = objectiveItems(schema).map(({ dimension, item }) => {
    const s = item.scoring;
    if (s.method !== 'OBJECTIVE') throw new Error('unreachable');
    const out: ObjectiveEntryItemDTO = {
      itemId: item.itemId,
      title: item.title,
      dimensionTitle: dimension.title,
      kind: s.kind,
      allowNotApplicable: s.allowNotApplicable === true,
      formula: s.formula,
    };
    if (item.bonus) out.bonus = true;
    if (s.maxScore !== undefined) out.maxScore = s.maxScore;
    if (s.unit) out.unit = s.unit;
    const naScore = objectiveNotApplicableScore(item);
    if (naScore !== undefined) out.notApplicableScore = naScore;
    const v = byId.get(item.itemId);
    if (v) {
      const complete = isObjectiveValueComplete(v);
      const value: NonNullable<ObjectiveEntryItemDTO['value']> = {
        itemId: v.itemId,
        notApplicable: v.notApplicable,
        target: v.target,
        actual: v.actual,
        comment: v.comment,
        complete,
        enteredBy: { userId: v.enteredBy, name: v.enteredByName ?? '' },
        enteredAt: v.enteredAt,
      };
      const result = rowResult(v);
      if (result) value.result = result;
      out.value = value;
    }
    return out;
  });
  return {
    executionId: execution.id,
    lifecycleStatus: execution.lifecycleStatus,
    editable,
    items,
    progress: {
      total: items.length,
      entered: items.filter((i) => i.value?.complete).length,
    },
  };
}
