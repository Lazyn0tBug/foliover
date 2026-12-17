import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { installGlobalErrorReporting } from './lib/error-report.ts';
import './index.css';

// 先装全局回报，再渲染：启动阶段的异常也能记到服务端日志
installGlobalErrorReporting();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scope="app">
    <App />
  </ErrorBoundary>,
);
