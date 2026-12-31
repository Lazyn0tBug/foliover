/**
 * 弹窗的纯逻辑（不依赖 DOM，配单测）：
 * - 打开中的弹窗按打开顺序入栈，按 Esc 只关最上面一个（确认框叠在编辑弹窗上时，不会连底下的一起关）。
 * - 焦点在弹窗内循环：Tab 到最后一个可聚焦元素后回到第一个，Shift+Tab 反之。
 */

export class DialogStack {
  private readonly open: number[] = [];
  private nextId = 1;

  /** 打开一个弹窗，返回它的编号；关闭时把编号交回 `pop`。 */
  push(): number {
    const id = this.nextId++;
    this.open.push(id);
    return id;
  }

  /** 关闭弹窗；不在最上面的也能移出（例如外层先卸载）。 */
  pop(id: number): void {
    const at = this.open.lastIndexOf(id);
    if (at >= 0) this.open.splice(at, 1);
  }

  isTop(id: number): boolean {
    return this.open.length > 0 && this.open[this.open.length - 1] === id;
  }

  get size(): number {
    return this.open.length;
  }
}

export const sharedDialogStack = new DialogStack();

/**
 * 焦点循环：给出可聚焦元素个数、当前焦点的位置（不在其中时为 -1）与方向，
 * 返回应把焦点移到哪个位置；返回 null 表示交给浏览器按默认处理。
 */
export function nextFocusIndex(count: number, current: number, backwards: boolean): number | null {
  if (count === 0) return null;
  if (current < 0) return backwards ? count - 1 : 0;
  if (backwards && current === 0) return count - 1;
  if (!backwards && current === count - 1) return 0;
  return null;
}
