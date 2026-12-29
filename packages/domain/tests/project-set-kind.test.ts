import { describe, expect, test } from 'bun:test';
import {
  assertProjectSetExists,
  assertReviewKindUsable,
  normalizeProjectSetInput,
} from '../src/index.ts';

describe('review kinds', () => {
  test('a deactivated kind cannot be used for a new review', () => {
    const kind = {
      kindCode: 'A_REVIEW',
      name: '甲评审',
      stageCode: 'INITIATION' as const,
      allowLateJoin: false,
      sortOrder: 1,
      isActive: true,
      defaultReviewModelId: null,
      defaultRubricId: null,
      defaultMaterialSetCode: null,
      isRequired: false,
      predecessorCodes: [],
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
