import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { installGlobalErrorReporting } from './lib/error-report.ts';
import { installPreloadErrorReload } from './lib/lazy-page.ts';
import './index.css';

// 先装全局回报，再渲染：启动阶段的异常也能记到服务端日志
installGlobalErrorReporting();
// 重新部署后旧页面取不到按需加载的代码文件时，整页刷新一次拿新版本
installPreloadErrorReload();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scope="app">
    <App />
  </ErrorBoundary>,
);
