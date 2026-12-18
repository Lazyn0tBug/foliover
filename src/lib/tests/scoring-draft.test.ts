import { describe, expect, test } from 'bun:test';
import {
  clearScoringDraft,
  clearScoringDrafts,
  loadScoringDraft,
  saveScoringDraft,
  scoringDraftKey,
  type DraftStore,
  type ScoringDraft,
} from '../scoring-draft.ts';

function memoryStore(): DraftStore & { keys(): string[] } {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    keys: () => [...map.keys()].sort(),
  };
}

const draft = (basedOnSubmittedAt: string | null): ScoringDraft => ({
  items: [{ itemId: 'i1', score: 8, comment: '结构清楚' }],
  overallComment: '整体可行',
  savedAt: '2026-12-18T00:30:00.000Z',
  basedOnSubmittedAt,
});

describe('评分暂存', () => {
  test('存入后按账号与轮次取回', () => {
    const store = memoryStore();
    saveScoringDraft(store, 'u1', 'e1', draft(null));
    expect(loadScoringDraft(store, 'u1', 'e1', null)).toEqual(draft(null));
    // 别的账号、别的轮次取不到
    expect(loadScoringDraft(store, 'u2', 'e1', null)).toBeNull();
    expect(loadScoringDraft(store, 'u1', 'e2', null)).toBeNull();
  });

  test('服务端的提交变了（他处重新提交过），暂存作废并删除', () => {
    const store = memoryStore();
    saveScoringDraft(store, 'u1', 'e1', draft('2026-12-18T01:00:00Z'));
    expect(loadScoringDraft(store, 'u1', 'e1', '2026-12-18T02:00:00Z')).toBeNull();
    expect(store.getItem(scoringDraftKey('u1', 'e1'))).toBeNull();

    // 未提交时存的暂存，在已经提交之后也作废
    saveScoringDraft(store, 'u1', 'e1', draft(null));
    expect(loadScoringDraft(store, 'u1', 'e1', '2026-12-18T02:00:00Z')).toBeNull();
  });

  test('格式不对的暂存丢弃，不报错', () => {
    const store = memoryStore();
    const key = scoringDraftKey('u1', 'e1');
    for (const bad of [
      'not json',
      'null',
      JSON.stringify({ items: 'x', overallComment: '', savedAt: 'x', basedOnSubmittedAt: null }),
      JSON.stringify({ items: [{}], overallComment: '', savedAt: 'x', basedOnSubmittedAt: null }),
      JSON.stringify({ items: [], overallComment: 1, savedAt: 'x', basedOnSubmittedAt: null }),
      JSON.stringify({ items: [], overallComment: '', savedAt: 1, basedOnSubmittedAt: null }),
    ]) {
      store.setItem(key, bad);
      expect(loadScoringDraft(store, 'u1', 'e1', null)).toBeNull();
      expect(store.getItem(key)).toBeNull();
    }
  });

  test('清除：单条、全部、只留某个账号；不碰别的存储项', () => {
    const store = memoryStore();
    store.setItem('foliover:chunk-reload-at', '1');
    saveScoringDraft(store, 'u1', 'e1', draft(null));
    saveScoringDraft(store, 'u1', 'e2', draft(null));
    saveScoringDraft(store, 'u2', 'e1', draft(null));

    clearScoringDraft(store, 'u1', 'e2');
    expect(store.keys()).toEqual([
      'foliover:chunk-reload-at',
      scoringDraftKey('u1', 'e1'),
      scoringDraftKey('u2', 'e1'),
    ]);

    clearScoringDrafts(store, 'u2');
    expect(store.keys()).toEqual(['foliover:chunk-reload-at', scoringDraftKey('u2', 'e1')]);

    clearScoringDrafts(store);
    expect(store.keys()).toEqual(['foliover:chunk-reload-at']);
  });

  test('存储不可用时静默放弃', () => {
    const broken: DraftStore = {
      length: 0,
      key: () => null,
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    expect(() => saveScoringDraft(broken, 'u1', 'e1', draft(null))).not.toThrow();
    expect(loadScoringDraft(broken, 'u1', 'e1', null)).toBeNull();
    expect(() => clearScoringDrafts(broken)).not.toThrow();
    expect(loadScoringDraft(undefined, 'u1', 'e1', null)).toBeNull();
  });
});
