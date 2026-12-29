import {
  CONFIRM_BASIS_LABELS,
  REVIEW_MODE_LABELS,
  REVIEW_NATURE_LABELS,
  type ConfirmBasis,
  type ReviewMode,
  type ReviewNature,
} from '../../../packages/domain/src/review/review-models.ts';
import type { ReviewModel } from '../../api/templates.ts';

export { CONFIRM_BASIS_LABELS, REVIEW_MODE_LABELS, REVIEW_NATURE_LABELS };

/** 编辑弹窗里的表单：数字都先以文字保存，提交时再转换，空白表示「不填」。 */
export interface ReviewModelDraft {
  name: string;
  nature: ReviewNature;
  reviewMode: ReviewMode;
  maxRounds: string;
  /** 每一次的分数上限，空白为满分；个数随最多次数增减。建议性评审不限次数、不设上限，两项不提交 */
  scoreCaps: string[];
  confirmBasis: ConfirmBasis;
  description: string;
  isActive: boolean;
}

export function emptyDraft(): ReviewModelDraft {
  return {
    name: '',
    nature: 'DECISIVE',
    reviewMode: 'FORMAL_MEETING',
    maxRounds: '1',
    scoreCaps: [''],
    confirmBasis: 'SCORE_RESULT',
    description: '',
    isActive: true,
  };
}

export function draftOf(m: ReviewModel): ReviewModelDraft {
  return {
    name: m.name,
    nature: m.nature,
    reviewMode: m.reviewMode,
    maxRounds: String(m.maxRounds ?? 1),
    scoreCaps: Array.from({ length: m.maxRounds ?? 1 }, (_, i) => {
      const cap = m.scoreCaps[i];
      return cap === null || cap === undefined ? '' : String(cap);
    }),
    confirmBasis: m.confirmBasis,
    description: m.description ?? '',
    isActive: m.isActive,
  };
}

/** 改最多次数时，分数上限的格子跟着增减。 */
export function withMaxRounds(draft: ReviewModelDraft, maxRounds: string): ReviewModelDraft {
  const n = Number(maxRounds);
  // 次数的上限由系统参数决定，后端校验；这里只防止格子数失控
  const count = Number.isInteger(n) && n >= 1 && n <= 99 ? n : draft.scoreCaps.length;
  const scoreCaps = Array.from({ length: count }, (_, i) => draft.scoreCaps[i] ?? '');
  return { ...draft, maxRounds, scoreCaps };
}

/** 换性质：两项保留在表单里，改回决定性时仍在；建议性评审提交时不带。 */
export function withNature(draft: ReviewModelDraft, nature: ReviewNature): ReviewModelDraft {
  return { ...draft, nature };
}

/** 表单转成请求体；数字格式不对时原样交给后端，由后端给出明确的错误。 */
export function draftToBody(draft: ReviewModelDraft) {
  const num = (text: string) => (text.trim() === '' ? null : Number(text.trim()));
  const advisory = draft.nature === 'ADVISORY';
  return {
    name: draft.name.trim(),
    nature: draft.nature,
    reviewMode: draft.reviewMode,
    maxRounds: advisory ? null : Number(draft.maxRounds),
    scoreCaps: advisory ? [] : draft.scoreCaps.map(num),
    confirmBasis: draft.confirmBasis,
    description: draft.description.trim() || null,
    isActive: draft.isActive,
  };
}

/** 次数与分数上限的一句话说明，如「最多 2 次；第 2 次最高 80 分」；不限次数的为「不限次数，不设上限」。 */
export function roundsSummary(m: Pick<ReviewModel, 'maxRounds' | 'scoreCaps'>): string {
  if (m.maxRounds === null) return '不限次数，不设上限';
  const head = m.maxRounds === 1 ? '一次' : `最多 ${m.maxRounds} 次`;
  const caps = m.scoreCaps
    .map((cap, i) => (cap === null ? null : `第 ${i + 1} 次最高 ${cap} 分`))
    .filter((x): x is string => x !== null);
  return caps.length > 0 ? `${head}；${caps.join('，')}` : head;
}
