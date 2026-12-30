/**
 * 专家组（DOC-02 §4.3、§8.3）：从人员库中有专家角色的人员组成，用于专家组评审。
 * 只停用不删除，停用后不能被评审新选；已选用的评审照常查看。
 */
import { DomainError } from '../../common/errors.ts';
import { isScoreBlind } from '../../common/permissions.ts';
import type { UserRecord } from '../../common/types.ts';

export interface ExpertGroup {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  /** 成员人员 id，按加入顺序 */
  memberIds: string[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export function normalizeExpertGroupName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name || name.length > 100) {
    throw new DomainError('VALIDATION_ERROR', '专家组名称须为 1~100 个字符');
  }
  return name;
}

export function normalizeExpertGroupDescription(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (text.length > 500) {
    throw new DomainError('VALIDATION_ERROR', '专家组说明不能超过 500 个字符');
  }
  return text || null;
}

export function normalizeExpertGroupMemberIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new DomainError('VALIDATION_ERROR', '专家组成员列表无效');
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const id = String(item ?? '').trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  if (out.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '专家组至少包含 1 位专家');
  }
  return out;
}

/** 校验专家组成员都有效且具有专家角色（DOC-02 §8.3 editExpertGroup）。 */
export function assertExpertGroupMembersValid(
  requestedIds: readonly string[],
  usersById: ReadonlyMap<string, UserRecord>,
): void {
  for (const id of requestedIds) {
    const u = usersById.get(id);
    if (!u) {
      throw new DomainError('VALIDATION_ERROR', `专家组成员不存在：${id}`);
    }
    if (u.status !== 'ACTIVE') {
      throw new DomainError(
        'VALIDATION_ERROR',
        `人员「${u.displayName}」账号已停用，不能加入专家组`,
      );
    }
    if (isScoreBlind(u)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `人员「${u.displayName}」为管理账号，不能加入专家组`,
      );
    }
    if (!u.isExpert) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `人员「${u.displayName}」没有专家角色，不能加入专家组`,
      );
    }
  }
}
