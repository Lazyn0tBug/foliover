import {
  itemMaxScore,
  removeSopAnchor,
  roundHalfUp,
  upsertSopAnchor,
  type HybridRubricDimensionDTO,
  type HybridRubricItemDTO,
  type HybridRubricSchemaDTO,
  type ScoringMethodDTO,
  type ScoringMethodType,
} from '../../../../packages/rubric-core/src/index.ts';
import { SCORING_METHOD_LABELS } from '../../../lib/labels.ts';
import { defaultObjectiveScoring } from '../ObjectiveItemEditor.tsx';

/**
 * 评分模型工作台的结构编辑：全部是纯函数，输入当前草稿、返回新草稿，不改动入参。
 * 结构（维度与评估项）和评分口径 SOP 要一起改的操作（增删评估项）以 RubricDraft 为单位，
 * 只改结构的操作直接以 schema 为单位。界面组件只负责把用户操作翻译成这些调用。
 */

export interface RubricDraft {
  schema: HybridRubricSchemaDTO;
  sop: string;
}

/**
 * 新评估项、新维度 id 的后缀：时间戳加 4 位随机字符，连续快速新增也不重复；
 * 只含小写字母与数字，拼上 `item_` / `dim_` 后符合 itemId 的 /^[a-z0-9_]+$/。
 */
export function newIdSuffix(now = Date.now()): string {
  const random = Math.floor(Math.random() * 36 ** 4)
    .toString(36)
    .padStart(4, '0');
  return `${now.toString(36)}${random}`;
}

/** 切换计分方式时的默认设置；能沿用的旧设置尽量沿用 */
export function defaultScoring(
  method: ScoringMethodType,
  old?: ScoringMethodDTO,
): ScoringMethodDTO {
  switch (method) {
    case 'EXPERT_SCORE':
      return {
        method,
        maxScore: old && 'maxScore' in old && old.maxScore && old.maxScore > 0 ? old.maxScore : 10,
        requireCommentBelowRatio: 0.8,
      };
    case 'EXPERT_PASS':
      return { method, voteRule: 'UNANIMOUS', requireCommentWhenFailed: true };
    case 'EXPERT_COMMENT':
      return { method };
    case 'OBJECTIVE':
      return defaultObjectiveScoring();
  }
}

const NEW_ITEM_TITLES: Record<ScoringMethodType, string> = {
  EXPERT_SCORE: '新增主观计分项',
  EXPERT_PASS: '新增主观通过项',
  EXPERT_COMMENT: '新增主观意见项',
  OBJECTIVE: '新增客观比较项',
};

/** 维度小计 = 非加分计分项满分之和；没有计分项的维度不显示小计。 */
export function normalizeDimensions(dims: HybridRubricDimensionDTO[]): HybridRubricDimensionDTO[] {
  return dims.map((d) => {
    const scored = d.items.filter((it) => !it.bonus && itemMaxScore(it) !== undefined);
    const scoreSum = scored.reduce((s, it) => s + Number(itemMaxScore(it) ?? 0), 0);
    return { ...d, maxScore: scored.length > 0 ? roundHalfUp(scoreSum, 2) : undefined };
  });
}

function withDimensions(
  schema: HybridRubricSchemaDTO,
  dims: HybridRubricDimensionDTO[],
): HybridRubricSchemaDTO {
  return { ...schema, dimensions: normalizeDimensions(dims) };
}

function mapItem(
  schema: HybridRubricSchemaDTO,
  dimIdx: number,
  itemIdx: number,
  fn: (item: HybridRubricItemDTO) => HybridRubricItemDTO,
): HybridRubricSchemaDTO {
  return withDimensions(
    schema,
    schema.dimensions.map((d, i) =>
      i === dimIdx ? { ...d, items: d.items.map((it, j) => (j === itemIdx ? fn(it) : it)) } : d,
    ),
  );
}

/** 总满分 = 非加分计分项满分之和（加分项的满分不计入） */
export function rawMaxScoreSum(schema: HybridRubricSchemaDTO): number {
  return schema.dimensions.reduce(
    (acc, d) =>
      acc +
      d.items.filter((it) => !it.bonus).reduce((s, it) => s + Number(itemMaxScore(it) ?? 0), 0),
    0,
  );
}

export function hasScoreItems(schema: HybridRubricSchemaDTO): boolean {
  return schema.dimensions.some((d) =>
    d.items.some((it) => !it.bonus && itemMaxScore(it) !== undefined),
  );
}

export function addDimension(draft: RubricDraft, suffix = newIdSuffix()): RubricDraft {
  const itemId = `item_${suffix}`;
  const nextDim: HybridRubricDimensionDTO = {
    dimensionId: `dim_${suffix}`,
    title: `${draft.schema.dimensions.length + 1}. 新增评估维度`,
    maxScore: 10,
    items: [
      {
        itemId,
        title: '新增计分项',
        categoryTag: 'ARCHITECTURE',
        sopAnchor: itemId,
        scoring: defaultScoring('EXPERT_SCORE'),
      },
    ],
  };
  return {
    schema: withDimensions(draft.schema, [...draft.schema.dimensions, nextDim]),
    sop: upsertSopAnchor(draft.sop, itemId, '### 新增计分项（10分）\n- 请补充评分口径与扣分依据。'),
  };
}

export function addItem(
  draft: RubricDraft,
  dimIdx: number,
  method: ScoringMethodType = 'EXPERT_SCORE',
  bonus = false,
  itemId = `item_${newIdSuffix()}`,
): RubricDraft {
  const newItem: HybridRubricItemDTO = {
    itemId,
    title: bonus ? '新增加分项' : NEW_ITEM_TITLES[method],
    categoryTag: 'GENERAL',
    sopAnchor: itemId,
    ...(bonus ? { bonus: true } : {}),
    scoring: bonus
      ? { method: 'EXPERT_SCORE', maxScore: 5, requireCommentBelowRatio: 0 }
      : defaultScoring(method),
  };
  return {
    schema: withDimensions(
      draft.schema,
      draft.schema.dimensions.map((d, i) =>
        i === dimIdx ? { ...d, items: [...d.items, newItem] } : d,
      ),
    ),
    sop: upsertSopAnchor(draft.sop, itemId, `### ${newItem.title}\n- 请填写评审细则与判定标准。`),
  };
}

export function renameDimension(
  schema: HybridRubricSchemaDTO,
  dimIdx: number,
  title: string,
): HybridRubricSchemaDTO {
  return {
    ...schema,
    dimensions: schema.dimensions.map((d, i) => (i === dimIdx ? { ...d, title } : d)),
  };
}

export function patchItem(
  schema: HybridRubricSchemaDTO,
  dimIdx: number,
  itemIdx: number,
  patch: Partial<HybridRubricItemDTO>,
): HybridRubricSchemaDTO {
  return mapItem(schema, dimIdx, itemIdx, (it) => ({ ...it, ...patch }));
}

export function switchScoringMethod(
  schema: HybridRubricSchemaDTO,
  dimIdx: number,
  itemIdx: number,
  method: ScoringMethodType,
): HybridRubricSchemaDTO {
  return mapItem(schema, dimIdx, itemIdx, (old) => {
    const next: HybridRubricItemDTO = { ...old, scoring: defaultScoring(method, old.scoring) };
    // 加分项只能是计分项
    if (method !== 'EXPERT_SCORE') delete next.bonus;
    return next;
  });
}

export function setItemBonus(
  schema: HybridRubricSchemaDTO,
  dimIdx: number,
  itemIdx: number,
  bonus: boolean,
): HybridRubricSchemaDTO {
  return mapItem(schema, dimIdx, itemIdx, (it) => {
    const { bonus: _drop, ...rest } = it;
    return bonus ? { ...rest, bonus: true } : rest;
  });
}

/** 删除评估项并删掉它的 SOP 段落；维度里只剩一项时不删。 */
export function removeItem(draft: RubricDraft, dimIdx: number, itemIdx: number): RubricDraft {
  const dim = draft.schema.dimensions[dimIdx];
  if (!dim || dim.items.length <= 1) return draft;
  const removed = dim.items[itemIdx];
  if (!removed) return draft;
  return {
    schema: withDimensions(
      draft.schema,
      draft.schema.dimensions.map((d, i) =>
        i === dimIdx ? { ...d, items: d.items.filter((_, j) => j !== itemIdx) } : d,
      ),
    ),
    sop: removeSopAnchor(draft.sop, removed.itemId),
  };
}

export function moveDimension(
  schema: HybridRubricSchemaDTO,
  idx: number,
  dir: -1 | 1,
): HybridRubricSchemaDTO {
  const target = idx + dir;
  if (target < 0 || target >= schema.dimensions.length) return schema;
  const next = [...schema.dimensions];
  [next[idx], next[target]] = [next[target]!, next[idx]!];
  return withDimensions(schema, next);
}

/** 删除维度及其评估项的 SOP 段落；只剩一个维度时不删。 */
export function removeDimension(draft: RubricDraft, dimIdx: number): RubricDraft {
  if (draft.schema.dimensions.length <= 1) return draft;
  const removed = draft.schema.dimensions[dimIdx];
  if (!removed) return draft;
  let sop = draft.sop;
  for (const it of removed.items) sop = removeSopAnchor(sop, it.itemId);
  return {
    schema: withDimensions(
      draft.schema,
      draft.schema.dimensions.filter((_, i) => i !== dimIdx),
    ),
    sop,
  };
}

export function summarizeRubricItems(schema?: HybridRubricSchemaDTO): string {
  if (!schema) return '—';
  const items = schema.dimensions.flatMap((d) => d.items);
  const counts: Record<string, number> = {};
  let bonus = 0;
  for (const it of items) {
    counts[it.scoring.method] = (counts[it.scoring.method] ?? 0) + 1;
    if (it.bonus) bonus += 1;
  }
  const parts: string[] = [];
  for (const m of ['EXPERT_SCORE', 'EXPERT_PASS', 'EXPERT_COMMENT', 'OBJECTIVE']) {
    if (counts[m]) parts.push(`${counts[m]} ${SCORING_METHOD_LABELS[m]}`);
  }
  if (bonus) parts.push(`含 ${bonus} 加分项`);
  return parts.join(' · ') || '空结构';
}

export function summarizeVerdictRule(schema?: HybridRubricSchemaDTO): string {
  if (!schema) return '—';
  const vr = schema.verdictRule;
  const passPart = vr.passScore !== undefined ? `及格线 ${vr.passScore}` : '只看通过项';
  const caps = schema.defaultRetryPolicy.attemptScoreCaps;
  const capPart = caps && caps.length > 0 ? ` · 各轮上限 [${caps.join('/')}]` : '';
  return `${passPart}${capPart}`;
}
