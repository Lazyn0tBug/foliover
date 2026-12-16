import { useEffect } from 'react';

/**
 * 未保存修改的提醒（v7.4）：有未保存的修改时，关闭或刷新页面由浏览器提示，
 * 应用内跳转（侧栏、返回按钮）由 confirmNavigation / confirmLeave 询问。
 * 浏览器自身的后退键不在此列。
 */
let dirtyGuards = 0;

export function useUnsavedGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    dirtyGuards += 1;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      dirtyGuards -= 1;
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty]);
}

/** 有未保存的修改时询问是否放弃；没有修改直接返回 true。 */
export function confirmLeave(dirty: boolean, what = '修改'): boolean {
  return !dirty || window.confirm(`还有未保存的${what}，离开后会丢失。确认离开？`);
}

/** 应用内跳转前调用：页面上有任何未保存的修改时询问。 */
export function confirmNavigation(): boolean {
  return confirmLeave(dirtyGuards > 0);
}
