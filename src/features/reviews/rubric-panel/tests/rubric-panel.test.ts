import { describe, expect, test } from 'bun:test';
import { ApiError } from '../../../../lib/api.ts';
import {
  confirmItems,
  heldByOtherText,
  importedMessage,
  isLockLost,
  lockLostMessage,
  panelAccess,
  resumeSaveDecision,
  rubricStatus,
  sameContent,
  toggleTick,
  versionStateLabel,
  type RubricContent,
} from '../rubric-panel.ts';

const content = (p: Partial<RubricContent> = {}) =>
  ({
    id: 'r1',
    name: '模型',
    sopMarkdown: null,
    schemaJson: { dimensions: [{ title: '维度一', items: [{ itemId: 'a' }, { itemId: 'b' }] }] },
    completedAt: null,
    ...p,
  }) as unknown as RubricContent;
const lock = (heldByMe: boolean, holder: { name: string } | null = null) =>
  ({ heldByMe, holder, expiresAt: null }) as never;

describe('isLockLost', () => {
  test('只认修改锁失效的错误码', () => {
    expect(isLockLost(new ApiError('RUBRIC_EDIT_LOCK_REQUIRED', 'x', 409))).toBe(true);
    expect(isLockLost(new ApiError('CONFLICT', 'x', 409))).toBe(false);
    expect(isLockLost(new Error('RUBRIC_EDIT_LOCK_REQUIRED'))).toBe(false);
  });
});

describe('sameContent', () => {
  test('换了版本 id 但内容相同算相同；空的 SOP 与 null 视为相同', () => {
    expect(sameContent(content(), content({ id: 'r2', sopMarkdown: '' } as never))).toBe(true);
  });
  test('名称、SOP、结构任一不同即不同；缺一方不算相同', () => {
    expect(sameContent(content(), content({ name: '别的' }))).toBe(false);
    expect(sameContent(content(), content({ sopMarkdown: '改过' }))).toBe(false);
    expect(sameContent(content(), content({ schemaJson: { dimensions: [] } } as never))).toBe(
      false,
    );
    expect(sameContent(null, content())).toBe(false);
  });
});

describe('panelAccess', () => {
  test('未开评、未关闭、本人持锁才可改', () => {
    expect(panelAccess({ locked: false, editLock: lock(true) }, false)).toEqual({
      editable: true,
      heldByOther: false,
    });
    expect(panelAccess({ locked: true, editLock: lock(true) }, false).editable).toBe(false);
    expect(panelAccess({ locked: false, editLock: lock(true) }, true).editable).toBe(false);
  });
  test('他人持锁时只读并显示；锁空闲时两者都不是', () => {
    expect(panelAccess({ locked: false, editLock: lock(false, { name: '王五' }) }, false)).toEqual({
      editable: false,
      heldByOther: true,
    });
    expect(panelAccess({ locked: false, editLock: lock(false) }, false)).toEqual({
      editable: false,
      heldByOther: false,
    });
  });
});

describe('resumeSaveDecision', () => {
  const base = content();
  test('重新取到锁且内容没变：接着保存', () => {
    expect(
      resumeSaveDecision({ rubric: content({ id: 'r9' }), editLock: lock(true) }, base),
    ).toEqual({ resume: true });
  });
  test('别人正在修改：说明是谁', () => {
    const d = resumeSaveDecision({ rubric: base, editLock: lock(false, { name: '王五' }) }, base);
    expect(d).toEqual({
      resume: false,
      message: '王五 正在修改这个评审的评分模型，本次修改没有保存',
    });
  });
  test('内容被改过或读不到：不覆盖', () => {
    const changed = resumeSaveDecision(
      { rubric: content({ name: '改过' }), editLock: lock(true) },
      base,
    );
    expect(changed.resume).toBe(false);
    expect(resumeSaveDecision(null, base).resume).toBe(false);
  });
});

describe('状态与提示文字', () => {
  test('选用与确认状态', () => {
    expect(rubricStatus(null, { current: true }).label).toBe('未选用');
    expect(rubricStatus(content(), { current: true }).label).toBe('已确认');
    expect(rubricStatus(content(), { current: false }).label).toBe('未确认');
  });
  test('版本状态', () => {
    expect(versionStateLabel({ completedAt: '2026-01-01' } as never, true)).toBe('完成');
    expect(versionStateLabel({ completedAt: null } as never, true)).toBe('本评审修改中');
    expect(versionStateLabel({ completedAt: null } as never, false)).toBe('编辑中');
  });
  test('锁失效提示', () => {
    expect(lockLostMessage('锁已过期', true)).toBe(
      '锁已过期。已重新载入，请检查最新内容后再操作。',
    );
    expect(lockLostMessage('锁已过期', false)).toBe('锁已过期。已重新载入。');
  });
  test('他人持锁提示', () => {
    expect(heldByOtherText({ holder: { name: '王五' } } as never, '12-17 10:00')).toBe(
      '王五 正在修改，你只能查看（无修改时 12-17 10:00 后释放）。',
    );
    expect(heldByOtherText({ holder: { name: '王五' } } as never, null)).toBe(
      '王五 正在修改，你只能查看。',
    );
  });
  test('导入提示', () => {
    expect(importedMessage('新模型', 0)).toBe(
      '已导入为新的评分模型「新模型」v1，请逐项检查后确认。',
    );
    expect(importedMessage(undefined, 2)).toBe(
      '已导入为新的评分模型「」v1，有 2 个公式有错误，请修改，请逐项检查后确认。',
    );
  });
});

describe('逐项检查', () => {
  test('条目带维度名', () => {
    expect(confirmItems(content()).map((x) => [x.dimension, x.item.itemId])).toEqual([
      ['维度一', 'a'],
      ['维度一', 'b'],
    ]);
  });
  test('勾选切换不改原集合', () => {
    const prev = new Set(['a']);
    expect([...toggleTick(prev, 'b')].sort()).toEqual(['a', 'b']);
    expect([...toggleTick(prev, 'a')]).toEqual([]);
    expect([...prev]).toEqual(['a']);
  });
});
