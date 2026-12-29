import type {
  ConfirmBasis,
  ReviewMode,
  ReviewModel,
  ReviewNature,
} from '../../../domain/src/review/review-models.ts';
import type { RowCodec } from './row-mappers.ts';

/** 模板与目录的行转换，两种数据库共用一份，差异由 RowCodec 提供（见 row-mappers.ts）。 */
export function createTemplateRowMappers(c: RowCodec) {
  function mapReviewModelRow(r: Record<string, any>): ReviewModel {
    const caps = c.json<unknown[]>('review_model.score_caps_json', r.score_caps_json, []);
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      nature: r.nature as ReviewNature,
      reviewMode: r.review_mode as ReviewMode,
      requiredExperts:
        r.required_experts === null || r.required_experts === undefined
          ? null
          : Number(r.required_experts),
      maxRounds: Number(r.max_rounds),
      scoreCaps: Array.isArray(caps) ? caps.map((x) => (x === null ? null : Number(x))) : [],
      allowRevoke: Boolean(r.allow_revoke),
      confirmBasis: r.confirm_basis as ConfirmBasis,
      description: r.description ?? null,
      isActive: Boolean(r.is_active),
      sortOrder: Number(r.sort_order ?? 1),
      createdAt: c.timeRequired(r.created_at),
      updatedAt: c.timeRequired(r.updated_at),
    };
  }

  return { mapReviewModelRow };
}
