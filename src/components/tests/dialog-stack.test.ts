import { describe, expect, test } from 'bun:test';
import { DialogStack, nextFocusIndex } from '../dialog-stack.ts';

describe('弹窗叠放：Esc 只关最上面一个', () => {
  test('后打开的在最上面，关掉后下面的回到最上面', () => {
    const stack = new DialogStack();
    const edit = stack.push();
    const confirm = stack.push();
    expect(stack.isTop(confirm)).toBe(true);
    expect(stack.isTop(edit)).toBe(false);
    stack.pop(confirm);
    expect(stack.isTop(edit)).toBe(true);
    stack.pop(edit);
    expect(stack.size).toBe(0);
    expect(stack.isTop(edit)).toBe(false);
  });

  test('下面的弹窗先卸载，也能移出且不影响上面的', () => {
    const stack = new DialogStack();
    const a = stack.push();
    const b = stack.push();
    stack.pop(a);
    expect(stack.isTop(b)).toBe(true);
    expect(stack.size).toBe(1);
    stack.pop(a);
    expect(stack.size).toBe(1);
  });
});

describe('弹窗内焦点循环', () => {
  test('最后一个按 Tab 回到第一个，第一个按 Shift+Tab 到最后一个', () => {
    expect(nextFocusIndex(3, 2, false)).toBe(0);
    expect(nextFocusIndex(3, 0, true)).toBe(2);
  });

  test('中间位置交给浏览器默认处理', () => {
    expect(nextFocusIndex(3, 1, false)).toBeNull();
    expect(nextFocusIndex(3, 1, true)).toBeNull();
  });

  test('焦点不在弹窗里时拉回第一个或最后一个；没有可聚焦元素时不处理', () => {
    expect(nextFocusIndex(3, -1, false)).toBe(0);
    expect(nextFocusIndex(3, -1, true)).toBe(2);
    expect(nextFocusIndex(0, -1, false)).toBeNull();
  });

  test('只有一个可聚焦元素时，焦点留在它上面', () => {
    expect(nextFocusIndex(1, 0, false)).toBe(0);
    expect(nextFocusIndex(1, 0, true)).toBe(0);
  });
});
