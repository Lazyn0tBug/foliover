import { type RetryPolicyDTO, validateRetryPolicy } from '../../../../rubric-core/src/index.ts';
import { DomainError } from '../../common/errors.ts';
import type { ReviewKind } from './types.ts';

/** 评审种类的默认再评约定：允许再评，最多 3 次有效评审。 */
export function defaultReviewKindRetryPolicy(): RetryPolicyDTO {
  return { allowRetry: true, maxAttempts: 3, attemptScoreCaps: [] };
}

export interface ReviewKindInput {
  kindCode: string;
  name: string;
  stageCode: string;
  defaultRubricCode?: string | null;
  defaultRetryPolicy?: unknown;
  allowLateJoin?: boolean;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * 校验评审种类词表（整表提交）。种类只停用不删除：提交中缺少的已有种类由调用方置为停用。
 * - 编码 2~32 位大写字母、数字或下划线，且不重复；
 * - 启用的种类必须绑定启用中的阶段；
 * - 默认评分模型若填写，必须是至少有一个完成版本的评分模型编码（v7.3，新建评审时取最新完成版本）；
 * - 默认再评约定沿用 rubric-core 的校验，未填时为“最多 3 次”。
 */
export function validateReviewKinds(
  kinds: ReviewKindInput[],
  ctx: {
    stageCodes: ReadonlySet<string>;
    activeStageCodes: ReadonlySet<string>;
    completedRubricCodes: ReadonlySet<string>;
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

      const defaultRubricCode = k.defaultRubricCode
        ? String(k.defaultRubricCode).trim().toUpperCase()
        : null;
      if (defaultRubricCode && !ctx.completedRubricCodes.has(defaultRubricCode)) {
        throw new DomainError(
          'VALIDATION_ERROR',
          `评审种类「${name}」的默认评分模型不存在或还没有完成的版本`,
        );
      }

      let defaultRetryPolicy = defaultReviewKindRetryPolicy();
      if (k.defaultRetryPolicy !== undefined && k.defaultRetryPolicy !== null) {
        const rp = validateRetryPolicy(k.defaultRetryPolicy);
        if (!rp.valid || !rp.data) {
          throw new DomainError(
            'VALIDATION_ERROR',
            `评审种类「${name}」的再评约定无效：${rp.errors.join('；')}`,
          );
        }
        defaultRetryPolicy = rp.data;
      }

      const sortOrder =
        Number.isInteger(k.sortOrder) && (k.sortOrder as number) >= 1
          ? (k.sortOrder as number)
          : idx + 1;

      return {
        kindCode,
        name,
        stageCode,
        defaultRubricCode,
        defaultRetryPolicy,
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
