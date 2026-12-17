import { useEffect, useState } from 'react';
import { confirmNavigation } from '../lib/unsaved.ts';
import { normalizePath } from './route-table.ts';

/**
 * 地址栏与页面同步：pushState 切换页面，浏览器前进后退（popstate）时跟着切换。
 * 页面有未保存的修改时先询问（confirmNavigation），用户取消则不切换。
 */
export function useLocationPath(): { path: string; navigate: (next: string) => void } {
  const [path, setPath] = useState<string>(() => window.location.pathname || '/');

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname || '/');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = (next: string) => {
    const normalized = normalizePath(next);
    if (normalized !== path && !confirmNavigation()) return;
    if (window.location.pathname !== normalized) {
      window.history.pushState({}, '', normalized);
    }
    setPath(normalized);
  };

  return { path, navigate };
}
