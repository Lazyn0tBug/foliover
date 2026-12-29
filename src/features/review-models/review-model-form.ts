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
  requiredExperts: string;
  maxRounds: string;
  /** 每一次的分数上限，空白为满分；个数随最多次数增减 */
  scoreCaps: string[];
  allowRevoke: boolean;
  confirmBasis: ConfirmBasis;
  description: string;
  isActive: boolean;
}

export function emptyDraft(): ReviewModelDraft {
  return {
    name: '',
    nature: 'DECISIVE',
    reviewMode: 'FORMAL_MEETING',
    requiredExperts: '',
    maxRounds: '1',
    scoreCaps: [''],
    allowRevoke: true,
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
    requiredExperts: m.requiredExperts === null ? '' : String(m.requiredExperts),
    maxRounds: String(m.maxRounds),
    scoreCaps: Array.from({ length: m.maxRounds }, (_, i) => {
      const cap = m.scoreCaps[i];
      return cap === null || cap === undefined ? '' : String(cap);
    }),
    allowRevoke: m.allowRevoke,
    confirmBasis: m.confirmBasis,
    description: m.description ?? '',
    isActive: m.isActive,
  };
}

/** 改最多次数时，分数上限的格子跟着增减；建议性评审只有一次。 */
export function withMaxRounds(draft: ReviewModelDraft, maxRounds: string): ReviewModelDraft {
  const n = Number(maxRounds);
  const count = Number.isInteger(n) && n >= 1 && n <= 10 ? n : draft.scoreCaps.length;
  const scoreCaps = Array.from({ length: count }, (_, i) => draft.scoreCaps[i] ?? '');
  return { ...draft, maxRounds, scoreCaps };
}

export function withNature(draft: ReviewModelDraft, nature: ReviewNature): ReviewModelDraft {
  return nature === 'ADVISORY' ? { ...withMaxRounds(draft, '1'), nature } : { ...draft, nature };
}

/** 表单转成请求体；数字格式不对时原样交给后端，由后端给出明确的错误。 */
export function draftToBody(draft: ReviewModelDraft) {
  const num = (text: string) => (text.trim() === '' ? null : Number(text.trim()));
  return {
    name: draft.name.trim(),
    nature: draft.nature,
    reviewMode: draft.reviewMode,
    requiredExperts: num(draft.requiredExperts),
    maxRounds: Number(draft.maxRounds),
    scoreCaps: draft.scoreCaps.map(num),
    allowRevoke: draft.allowRevoke,
    confirmBasis: draft.confirmBasis,
    description: draft.description.trim() || null,
    isActive: draft.isActive,
  };
}

/** 次数与分数上限的一句话说明，如「最多 2 次；第 2 次最高 80 分」。 */
export function roundsSummary(m: Pick<ReviewModel, 'maxRounds' | 'scoreCaps'>): string {
  const head = m.maxRounds === 1 ? '一次' : `最多 ${m.maxRounds} 次`;
  const caps = m.scoreCaps
    .map((cap, i) => (cap === null ? null : `第 ${i + 1} 次最高 ${cap} 分`))
    .filter((x): x is string => x !== null);
  return caps.length > 0 ? `${head}；${caps.join('，')}` : head;
}
