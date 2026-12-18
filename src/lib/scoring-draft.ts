import type { ItemScoreDTO } from '../../packages/rubric-core/src/index.ts';

/**
 * 专家评分表的暂存。
 *
 * 评分表只在点「提交」时写到服务端。填到一半登录失效（会话过期、他处退出、管理员重置密码），
 * 页面切回登录页，已填的分数与意见随之丢失。这里把未提交的内容暂存在浏览器的 sessionStorage：
 * - 同一标签页内刷新、重新登录后回到评分页可恢复；
 * - 关闭标签页即清除，不留在共用电脑上（因此不用 localStorage）；
 * - 按「账号 + 评审轮次」分开存，换了账号看不到别人的暂存；主动退出时全部清除。
 *
 * 暂存记下它基于哪一次提交（submittedAt，未提交过为 null）。恢复时服务端的提交已经变了
 * （例如在另一个标签页重新提交过），说明暂存已过时，直接丢弃，免得用旧内容覆盖新提交。
 *
 * 暂存不是服务端草稿，服务端仍只认提交；内容格式由提交时的后端校验把关，这里只做形状检查。
 */

const KEY_PREFIX = 'foliover:scoring-draft:';

export interface ScoringDraft {
  items: ItemScoreDTO[];
  overallComment: string;
  /** 暂存时间（ISO 8601），恢复时提示给用户 */
  savedAt: string;
  /** 暂存基于的那次提交的时间；未提交过为 null */
  basedOnSubmittedAt: string | null;
}

/** sessionStorage 的子集，便于测试时换成内存实现。 */
export interface DraftStore {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function scoringDraftKey(userId: string, execId: string): string {
  return `${KEY_PREFIX}${userId}:${execId}`;
}

function isItemScore(value: unknown): value is ItemScoreDTO {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { itemId?: unknown }).itemId === 'string'
  );
}

function parseDraft(raw: string | null): ScoringDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ScoringDraft> | null;
    if (
      !v ||
      !Array.isArray(v.items) ||
      !v.items.every(isItemScore) ||
      typeof v.overallComment !== 'string' ||
      typeof v.savedAt !== 'string' ||
      !(v.basedOnSubmittedAt === null || typeof v.basedOnSubmittedAt === 'string')
    ) {
      return null;
    }
    return {
      items: v.items,
      overallComment: v.overallComment,
      savedAt: v.savedAt,
      basedOnSubmittedAt: v.basedOnSubmittedAt,
    };
  } catch {
    return null;
  }
}

/**
 * 取出可以恢复的暂存：没有、格式不对或基于的提交已经变了时返回 null，并把无用的暂存删掉。
 * currentSubmittedAt 是服务端当前那次提交的时间（未提交过为 null）。
 */
export function loadScoringDraft(
  store: DraftStore | undefined,
  userId: string,
  execId: string,
  currentSubmittedAt: string | null,
): ScoringDraft | null {
  if (!store) return null;
  const key = scoringDraftKey(userId, execId);
  try {
    const draft = parseDraft(store.getItem(key));
    if (!draft || draft.basedOnSubmittedAt !== currentSubmittedAt) {
      store.removeItem(key);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

/** 写入暂存。存储不可用或已满时静默放弃：暂存只是兜底，不能影响填表。 */
export function saveScoringDraft(
  store: DraftStore | undefined,
  userId: string,
  execId: string,
  draft: ScoringDraft,
): void {
  if (!store) return;
  try {
    store.setItem(scoringDraftKey(userId, execId), JSON.stringify(draft));
  } catch {
    // 存储不可用（隐私模式、配额已满）时不暂存
  }
}

export function clearScoringDraft(
  store: DraftStore | undefined,
  userId: string,
  execId: string,
): void {
  if (!store) return;
  try {
    store.removeItem(scoringDraftKey(userId, execId));
  } catch {
    // 同上
  }
}

/**
 * 清除暂存：不给 keepUserId 时清除全部（主动退出），给了则只保留该账号的（换账号登录后
 * 清掉上一个账号留在本标签页的暂存）。
 */
export function clearScoringDrafts(store: DraftStore | undefined, keepUserId?: string): void {
  if (!store) return;
  try {
    const keep = keepUserId ? `${KEY_PREFIX}${keepUserId}:` : null;
    const doomed: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key?.startsWith(KEY_PREFIX) && !(keep && key.startsWith(keep))) doomed.push(key);
    }
    for (const key of doomed) store.removeItem(key);
  } catch {
    // 同上
  }
}

/** 浏览器的 sessionStorage；拿不到（禁用存储、非浏览器环境）时返回 undefined。 */
export function sessionDraftStore(): DraftStore | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}
