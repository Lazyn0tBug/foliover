import { describe, expect, test } from 'bun:test';
import {
  assertProjectSetExists,
  assertReviewKindUsable,
  normalizeProjectSetInput,
  validateReviewKinds,
} from '../src/index.ts';

const ctx = {
  stageCodes: new Set(['INITIATION', 'DESIGN', 'OLD']),
  activeStageCodes: new Set(['INITIATION', 'DESIGN']),
};

describe('review kinds', () => {
  test('normalizes code and defaults sort order (no default rubric or retry policy)', () => {
    const [k] = validateReviewKinds(
      [{ kindCode: 'init_review', name: ' 立项评审 ', stageCode: 'INITIATION' }],
      ctx,
    );
    expect(k.kindCode).toBe('INIT_REVIEW');
    expect(k.name).toBe('立项评审');
    expect('defaultRetryPolicy' in k).toBe(false);
    expect('defaultRubricCode' in k).toBe(false);
    expect(k.sortOrder).toBe(1);
    expect(k.isActive).toBe(true);
    expect(k.allowLateJoin).toBe(false);
  });

  test('rejects duplicate codes and unknown stages', () => {
    expect(() =>
      validateReviewKinds(
        [
          { kindCode: 'A_REVIEW', name: 'a', stageCode: 'INITIATION' },
          { kindCode: 'a_review', name: 'b', stageCode: 'DESIGN' },
        ],
        ctx,
      ),
    ).toThrow('重复');
    expect(() =>
      validateReviewKinds([{ kindCode: 'A_REVIEW', name: 'a', stageCode: 'NOPE' }], ctx),
    ).toThrow();
  });

  test('an active kind needs an active stage; an inactive one may keep a retired stage', () => {
    expect(() =>
      validateReviewKinds([{ kindCode: 'A_REVIEW', name: 'a', stageCode: 'OLD' }], ctx),
    ).toThrow();
    const [k] = validateReviewKinds(
      [{ kindCode: 'A_REVIEW', name: 'a', stageCode: 'OLD', isActive: false }],
      ctx,
    );
    expect(k.isActive).toBe(false);
  });

  test('a deactivated kind cannot be used for a new review', () => {
    const kind = {
      kindCode: 'A_REVIEW',
      name: '甲评审',
      stageCode: 'INITIATION',
      allowLateJoin: false,
      sortOrder: 1,
      isActive: true,
      revision: 1,
    };
    expect(assertReviewKindUsable(kind).kindCode).toBe('A_REVIEW');
    expect(() => assertReviewKindUsable({ ...kind, isActive: false })).toThrow('已停用');
    expect(() => assertReviewKindUsable(undefined)).toThrow('不存在');
  });
});

describe('project projectSets', () => {
  test('create requires a valid code and a name', () => {
    expect(normalizeProjectSetInput({ code: 'b2026_01', name: '一批' }, 'create')).toEqual({
      code: 'B2026_01',
      name: '一批',
    });
    expect(() => normalizeProjectSetInput({ code: 'x', name: '一批' }, 'create')).toThrow();
    expect(() => normalizeProjectSetInput({ code: 'B1', name: ' ' }, 'create')).toThrow();
  });

  test('update leaves unspecified fields alone and clears an empty description', () => {
    expect(normalizeProjectSetInput({ description: '  ' }, 'update')).toEqual({
      description: null,
    });
    expect(() => normalizeProjectSetInput({ sortOrder: 0 }, 'update')).toThrow();
  });

  test('a projectSet has no status; any existing projectSet accepts projects', () => {
    const projectSet = {
      id: 'b1',
      code: 'B1',
      name: '一批',
      description: null,
      sortOrder: 1,
      createdAt: '',
      updatedAt: '',
    };
    expect(assertProjectSetExists(projectSet).id).toBe('b1');
    expect(() => assertProjectSetExists(undefined)).toThrow('不存在');
  });
});
