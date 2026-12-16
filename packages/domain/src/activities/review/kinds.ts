import { DomainError } from '../../common/errors.ts';
import type { ReviewKind } from './types.ts';

export interface ReviewKindInput {
  kindCode: string;
  name: string;
  stageCode: string;
  allowLateJoin?: boolean;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * 校验评审种类词表（整表提交）。种类只停用不删除：提交中缺少的已有种类由调用方置为停用。
 * - 编码 2~32 位大写字母、数字或下划线，且不重复；
 * - 启用的种类必须绑定启用中的阶段；
 * - v7.4：种类只用于分类，不再带默认评分模型与再评规则。
 */
export function validateReviewKinds(
  kinds: ReviewKindInput[],
  ctx: {
    stageCodes: ReadonlySet<string>;
    activeStageCodes: ReadonlySet<string>;
  },
): Array<Omit<ReviewKind, 'revision'>> {
  if (!Array.isArray(kinds)) {
    throw new DomainError('VALIDATION_ERROR', 'kinds 必须为数组');
  }
  const seen = new Set<string>();
  return kinds
    .map((k, idx) => {
      const kindCode = String(k.kindCode ?? '')
        .trim()
        .toUpperCase();
      if (!/^[A-Z0-9_]{2,32}$/.test(kindCode)) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `评审种类编码 "${k.kindCode}" 仅支持 2~32 位大写字母、数字或下划线`,
        );
      }
      if (seen.has(kindCode)) {
        throw new DomainError('VALIDATION_ERROR', `评审种类编码重复: ${kindCode}`);
      }
      seen.add(kindCode);

      const name = String(k.name ?? '').trim();
      if (!name || name.length > 60) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `评审种类 ${kindCode} 名称长度必须在 1~60 字符之间`,
        );
      }

      const isActive = k.isActive !== false;
      const stageCode = String(k.stageCode ?? '')
        .trim()
        .toUpperCase();
      if (!ctx.stageCodes.has(stageCode)) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `评审种类「${name}」绑定的阶段 ${stageCode} 不存在`,
        );
      }
      if (isActive && !ctx.activeStageCodes.has(stageCode)) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `评审种类「${name}」绑定的阶段 ${stageCode} 已停用，请先停用该种类或改绑阶段`,
        );
      }

      const sortOrder =
        Number.isInteger(k.sortOrder) && (k.sortOrder as number) >= 1
          ? (k.sortOrder as number)
          : idx + 1;

      return {
        kindCode,
        name,
        stageCode,
        allowLateJoin: k.allowLateJoin === true,
        sortOrder,
        isActive,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/** 新建评审时使用：种类必须存在且启用。停用的种类不能再用于新评审，已有评审不受影响。 */
export function assertReviewKindUsable(kind: ReviewKind | undefined): ReviewKind {
  if (!kind) {
    throw new DomainError('VALIDATION_ERROR', '指定的评审种类不存在');
  }
  if (!kind.isActive) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      `评审种类「${kind.name}」已停用，不能用于新评审`,
    );
  }
  return kind;
}
