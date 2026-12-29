import { DomainError } from '../common/errors.ts';

/**
 * 评审模型：评审怎样进行。性质、组织方式、专家人数、次数与各次分数上限、能否撤回、确认依据。
 * 评审模型与评分模型分开，可以自由组合；评审选用评审模型时复制一份评审规则。
 * 修改评审模型只影响之后选用它的评审。评审模型只停用、不删除。
 */

export type ReviewNature = 'DECISIVE' | 'ADVISORY';
export type ReviewMode = 'EXPERT_GROUP' | 'FORMAL_MEETING';
export type ConfirmBasis = 'SIGNED_MATERIAL' | 'SCORE_RESULT';

export const REVIEW_NATURE_LABELS: Record<ReviewNature, string> = {
  DECISIVE: '决定性',
  ADVISORY: '建议性',
};
export const REVIEW_MODE_LABELS: Record<ReviewMode, string> = {
  EXPERT_GROUP: '专家组评审',
  FORMAL_MEETING: '正式评审会',
};
export const CONFIRM_BASIS_LABELS: Record<ConfirmBasis, string> = {
  SIGNED_MATERIAL: '签字材料',
  SCORE_RESULT: '评分结果',
};

export interface ReviewModel {
  id: string;
  /** 系统写入，唯一 */
  code: string;
  name: string;
  nature: ReviewNature;
  reviewMode: ReviewMode;
  /** 正式评审会为每场的人数，专家组评审为每个项目的人数；不设统一的缺省值 */
  requiredExperts: number | null;
  /** 最多次数；建议性评审为 1 */
  maxRounds: number;
  /** 各次的分数上限，按次序给出；null 即满分。个数不超过最多次数，少给的次数按满分 */
  scoreCaps: Array<number | null>;
  allowRevoke: boolean;
  confirmBasis: ConfirmBasis;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** 业务管理员可维护的属性 */
export type ReviewModelFields = Omit<ReviewModel, 'id' | 'code' | 'createdAt' | 'updatedAt'>;

export type ReviewModelInput = Partial<{
  name: unknown;
  nature: unknown;
  reviewMode: unknown;
  requiredExperts: unknown;
  maxRounds: unknown;
  scoreCaps: unknown;
  allowRevoke: unknown;
  confirmBasis: unknown;
  description: unknown;
  isActive: unknown;
  sortOrder: unknown;
}>;

const NATURES: readonly ReviewNature[] = ['DECISIVE', 'ADVISORY'];
const MODES: readonly ReviewMode[] = ['EXPERT_GROUP', 'FORMAL_MEETING'];
const BASES: readonly ConfirmBasis[] = ['SIGNED_MATERIAL', 'SCORE_RESULT'];
const MAX_ROUNDS_LIMIT = 10;
const MAX_EXPERTS_LIMIT = 50;

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  return invalid(`${label}取值不正确`);
}

/**
 * 校验并规整评审模型的属性。新建时 base 为空，各项必填；修改时以原有属性为底，
 * 只覆盖提交了的项，再按整体校验（例如改为建议性时，最多次数须为 1）。
 * - 名称 1~60 字；
 * - 最多次数 1~10；建议性评审为 1；
 * - 各次分数上限的个数不超过最多次数，每个为空（满分）或大于 0 的数；
 * - 专家人数为空或 1~50 的整数。
 */
export function normalizeReviewModel(
  input: ReviewModelInput,
  base?: ReviewModelFields,
): ReviewModelFields {
  const has = (key: keyof ReviewModelInput) => input[key] !== undefined;
  const take = <K extends keyof ReviewModelFields>(key: K): unknown =>
    has(key as keyof ReviewModelInput) ? input[key as keyof ReviewModelInput] : base?.[key];

  const name = String(take('name') ?? '').trim();
  if (!name || name.length > 60) invalid('评审模型名称长度必须在 1~60 字符之间');

  const nature = pickEnum(take('nature'), NATURES, '性质');
  const reviewMode = pickEnum(take('reviewMode'), MODES, '组织方式');
  const confirmBasis = pickEnum(take('confirmBasis'), BASES, '确认依据');

  const rawExperts = take('requiredExperts');
  let requiredExperts: number | null = null;
  if (rawExperts !== null && rawExperts !== undefined && rawExperts !== '') {
    const n = Number(rawExperts);
    if (!Number.isInteger(n) || n < 1 || n > MAX_EXPERTS_LIMIT) {
      invalid(`专家人数须为 1~${MAX_EXPERTS_LIMIT} 的整数，或不填`);
    }
    requiredExperts = n;
  }

  const maxRounds = Number(take('maxRounds'));
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > MAX_ROUNDS_LIMIT) {
    invalid(`最多次数须为 1~${MAX_ROUNDS_LIMIT} 的整数`);
  }
  if (nature === 'ADVISORY' && maxRounds !== 1) {
    invalid('建议性评审的最多次数为 1');
  }

  const rawCaps = take('scoreCaps') ?? [];
  if (!Array.isArray(rawCaps)) invalid('各次分数上限必须为列表');
  if (rawCaps.length > maxRounds) {
    invalid(`各次分数上限有 ${rawCaps.length} 个，超过了最多次数 ${maxRounds}`);
  }
  const scoreCaps = rawCaps.map((c, idx) => {
    if (c === null || c === undefined || c === '') return null;
    const n = Number(c);
    if (!Number.isFinite(n) || n <= 0) invalid(`第 ${idx + 1} 次的分数上限须为大于 0 的数，或不填`);
    return n;
  });
  // 末尾的「满分」不必保存
  while (scoreCaps.length > 0 && scoreCaps[scoreCaps.length - 1] === null) scoreCaps.pop();

  const allowRevoke = take('allowRevoke');
  if (typeof allowRevoke !== 'boolean') invalid('能否撤回须为是或否');

  const rawDescription = take('description');
  const description =
    rawDescription === null || rawDescription === undefined
      ? null
      : String(rawDescription).trim() || null;
  if (description && description.length > 500) invalid('说明不超过 500 字');

  const rawActive = take('isActive');
  const isActive = rawActive === undefined ? true : rawActive === true;

  const rawSort = take('sortOrder');
  const sortOrder = rawSort === undefined ? 1 : Number(rawSort);
  if (!Number.isInteger(sortOrder) || sortOrder < 1) invalid('次序须为正整数');

  return {
    name,
    nature,
    reviewMode,
    requiredExperts,
    maxRounds,
    scoreCaps,
    allowRevoke,
    confirmBasis,
    description,
    isActive,
    sortOrder,
  };
}

/** 新评审模型的编码：RM_ 加三位序号，取已有编码里最大的序号加一。 */
export function nextReviewModelCode(existingCodes: readonly string[]): string {
  const max = existingCodes.reduce((acc, code) => {
    const m = /^RM_(\d+)$/.exec(code);
    return m ? Math.max(acc, Number(m[1])) : acc;
  }, 0);
  return `RM_${String(max + 1).padStart(3, '0')}`;
}

/** 第几次评审（从 1 起）的分数上限；没有给出的次数为满分（null）。 */
export function scoreCapOfRound(
  model: Pick<ReviewModel, 'scoreCaps'>,
  round: number,
): number | null {
  return model.scoreCaps[round - 1] ?? null;
}
