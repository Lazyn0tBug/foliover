import { Component, type ErrorInfo, type ReactNode } from 'react';
import { describeThrown, reportClientError } from '../lib/error-report.ts';
import { shortTraceId } from '../lib/errors.ts';

interface Props {
  children: ReactNode;
  /** app：整个应用崩溃，只能刷新；page：某个页面崩溃，侧边栏还在，可以重试或回工作台。 */
  scope: 'app' | 'page';
  /** page 范围下「返回工作台」的跳转。 */
  onHome?: () => void;
}

interface State {
  failed: boolean;
  reportId: string | null;
}

/**
 * 页面渲染出错时的兜底：显示出错提示和错误编号，并把错误（含组件栈）回报到服务端日志。
 * 没有它时，React 渲染中的异常会让整页变成空白。
 * 只能接住渲染与生命周期里的异常；事件处理和异步代码里的异常由全局回报接住。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, reportId: null };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    const { message, stack } = describeThrown(error);
    const reportId = reportClientError(
      {
        kind: 'render',
        message,
        stack,
        componentStack: info.componentStack ?? undefined,
      },
      error,
    );
    this.setState({ reportId });
  }

  private retry = () => this.setState({ failed: false, reportId: null });

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const { scope, onHome } = this.props;
    const { reportId } = this.state;

    const body = (
      <div className="max-w-md w-full bg-white border border-rose-200 rounded-lg p-6 space-y-3 shadow-sm">
        <h2 className="text-base font-semibold text-rose-700">页面出错了</h2>
        <p className="text-sm text-slate-600">
          {scope === 'page'
            ? '这一页遇到了意外错误，已自动记录。可以重试，或先回到工作台继续其他工作。'
            : '应用遇到了意外错误，已自动记录。请刷新页面后再试。'}
        </p>
        {reportId && (
          <p className="text-xs text-slate-500">
            错误编号：
            <span className="font-mono text-slate-700 select-all">{shortTraceId(reportId)}</span>
            （向管理员反馈时请提供）
          </p>
        )}
        <div className="flex gap-2 pt-1">
          {scope === 'page' && (
            <button
              type="button"
              onClick={this.retry}
              className="px-3 py-1.5 text-sm rounded bg-slate-900 text-white hover:bg-slate-700"
            >
              重试
            </button>
          )}
          {scope === 'page' && onHome && (
            <button
              type="button"
              // 路由一变，外层按路由重建本组件，出错状态随之清掉；不先重试，免得出错页再渲染一次
              onClick={onHome}
              className="px-3 py-1.5 text-sm rounded border border-slate-300 hover:bg-slate-50"
            >
              返回工作台
            </button>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={
              scope === 'app'
                ? 'px-3 py-1.5 text-sm rounded bg-slate-900 text-white hover:bg-slate-700'
                : 'px-3 py-1.5 text-sm rounded border border-slate-300 hover:bg-slate-50'
            }
          >
            刷新页面
          </button>
        </div>
      </div>
    );

    return scope === 'app' ? (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">{body}</div>
    ) : (
      <div className="flex justify-center py-12">{body}</div>
    );
  }
}
