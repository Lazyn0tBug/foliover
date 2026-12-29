import { DomainError } from '../common/errors.ts';

/**
 * 评审模型：评审怎样进行。性质、组织方式、次数与各次分数上限、确认依据。
 * 评审模型代表评审的性质，评审只选用、不另改；评审第一次开评时记下当时的内容（评审规则）。
 * 修改评审模型只影响还没有开评的评审。评审模型只停用、不删除。专家人数是日常安排，不在模型里。
 * 建议性评审不限次数、不设分数上限：没有通过就可以再评，不决定项目的环节与结局。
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
  /** 最多次数；上限是系统参数 review.maxRoundsLimit。建议性评审不限次数，为 null */
  maxRounds: number | null;
  /** 各次的分数上限，按次序给出；null 即满分。个数不超过最多次数，少给的次数按满分；建议性评审为空 */
  scoreCaps: Array<number | null>;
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
  maxRounds: unknown;
  scoreCaps: unknown;
  confirmBasis: unknown;
  description: unknown;
  isActive: unknown;
  sortOrder: unknown;
}>;

const NATURES: readonly ReviewNature[] = ['DECISIVE', 'ADVISORY'];
const MODES: readonly ReviewMode[] = ['EXPERT_GROUP', 'FORMAL_MEETING'];
const BASES: readonly ConfirmBasis[] = ['SIGNED_MATERIAL', 'SCORE_RESULT'];
/** 最多次数的上限（系统参数 review.maxRoundsLimit）的缺省值与允许范围 */
export const DEFAULT_MAX_ROUNDS_LIMIT = 10;
const MAX_ROUNDS_LIMIT_RANGE = { min: 1, max: 99 };

/** 规整系统参数里的最多次数上限：不是 1~99 的整数时用缺省值 10。 */
export function normalizeMaxRoundsLimit(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= MAX_ROUNDS_LIMIT_RANGE.min && n <= MAX_ROUNDS_LIMIT_RANGE.max
    ? n
    : DEFAULT_MAX_ROUNDS_LIMIT;
}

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
 * 只覆盖提交了的项，再按整体校验（例如由建议性改为决定性时，须给出最多次数）。
 * - 名称 1~60 字；
 * - 决定性评审：最多次数为 1 到上限（系统参数，缺省 10）的整数，上限只约束新建与改了次数的；
 *   各次分数上限的个数不超过最多次数，每个为空（满分）或大于 0 的数；
 * - 建议性评审：不限次数、不设分数上限，提交的次数与上限不保存。
 */
export function normalizeReviewModel(
  input: ReviewModelInput,
  base?: ReviewModelFields,
  maxRoundsLimit: number = DEFAULT_MAX_ROUNDS_LIMIT,
): ReviewModelFields {
  const has = (key: keyof ReviewModelInput) => input[key] !== undefined;
  const take = <K extends keyof ReviewModelFields>(key: K): unknown =>
    has(key as keyof ReviewModelInput) ? input[key as keyof ReviewModelInput] : base?.[key];

  const name = String(take('name') ?? '').trim();
  if (!name || name.length > 60) invalid('评审模型名称长度必须在 1~60 字符之间');

  const nature = pickEnum(take('nature'), NATURES, '性质');
  const reviewMode = pickEnum(take('reviewMode'), MODES, '组织方式');
  const confirmBasis = pickEnum(take('confirmBasis'), BASES, '确认依据');

  const { maxRounds, scoreCaps } =
    nature === 'ADVISORY'
      ? { maxRounds: null, scoreCaps: [] }
      : decisiveRounds(take('maxRounds'), take('scoreCaps'), base, maxRoundsLimit);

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
    maxRounds,
    scoreCaps,
    confirmBasis,
    description,
    isActive,
    sortOrder,
  };
}

/** 决定性评审的最多次数与各次分数上限。 */
function decisiveRounds(
  rawMax: unknown,
  rawCapsInput: unknown,
  base: ReviewModelFields | undefined,
  maxRoundsLimit: number,
): { maxRounds: number; scoreCaps: Array<number | null> } {
  const maxRounds = rawMax === null || rawMax === undefined || rawMax === '' ? NaN : Number(rawMax);
  // 上限只约束新建与改了次数的模型：调低上限后，已有模型改别的属性不受影响。
  const limit = !base || maxRounds !== base.maxRounds ? maxRoundsLimit : Infinity;
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > limit) {
    invalid(`最多次数须为 1~${maxRoundsLimit} 的整数`);
  }
  const rawCaps = rawCapsInput ?? [];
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
  return { maxRounds, scoreCaps };
}

/** 新评审模型的编码：RM_ 加三位序号，取已有编码里最大的序号加一。 */
export function nextReviewModelCode(existingCodes: readonly string[]): string {
  const max = existingCodes.reduce((acc, code) => {
    const m = /^RM_(\d+)$/.exec(code);
    return m ? Math.max(acc, Number(m[1])) : acc;
  }, 0);
  return `RM_${String(max + 1).padStart(3, '0')}`;
}
