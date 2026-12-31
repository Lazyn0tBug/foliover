import { useEffect, useRef, useState } from 'react';
import { History, Loader2, Sparkles } from 'lucide-react';
import { formatDateTime } from '../../lib/api.ts';
import {
  getDashboardAnalysis,
  listDashboardAnalyses,
  startDashboardAnalysis,
  type DashboardAnalysis,
  type DashboardAnalysisList,
  type DashboardAnalysisRunResult,
} from '../../api/dashboard.ts';
import { findJobToResume, markJobSeen, waitForJob, type LongJob } from '../../api/jobs.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Notice } from '../../components/Notice.tsx';

/**
 * 看板 AI 增强分析面板（仅业务管理员）。整体视图按当前筛选、单项目视图按该项目生成。
 * 手动点「生成分析」，生成在服务端后台进行，页面轮询进度；每次结果都保存，可查看历史；
 * 底层数据变动后提示可重新生成。没有启用的模型时按钮不可用。
 * 生成中离开或刷新页面不影响生成：回到同一范围时接着显示进度；离开期间失败的，回来补一次提示。
 */

export type AnalysisScope =
  | { type: 'OVERVIEW'; projectSetId?: string; stageCode?: string; reviewId?: string }
  | { type: 'PROJECT'; projectId: string };

interface Point {
  title: string;
  detail: string;
  refs: string[];
}

type Analysis = DashboardAnalysis;
type AnalysisState = DashboardAnalysisList;

const TOOL_TEXT: Record<string, string> = {
  get_overview: '已读取看板统计',
  list_projects: '已读取项目列表',
  get_project_detail: '已读取项目评审明细',
  get_round_submissions: '已读取专家逐项填报（不署名）',
  submit_analysis: '已写出分析',
};

/** 把进度事件换成给人看的一句话（不显示内部工具名）。 */
function stageText(d: { stage: string; detail?: string }): string {
  if (d.stage === 'TOOL_EXECUTED') {
    const tool = d.detail?.replace(/^已执行工具\s*/, '') ?? '';
    return TOOL_TEXT[tool] ?? '正在读取数据';
  }
  if (d.stage === 'VERIFYING') return '正在核对引用与格式';
  return d.detail ?? '分析中';
}

/** 范围换成查询参数；序列化后的字符串用来判断范围是否已经切换。 */
function paramsOf(scope: AnalysisScope): Record<string, string | undefined> {
  if (scope.type === 'PROJECT') return { scope: scope.type, projectId: scope.projectId };
  return {
    scope: scope.type,
    projectSetId: scope.projectSetId,
    stageCode: scope.stageCode,
    reviewId: scope.reviewId,
  };
}

function PointList({ title, points, tone }: { title: string; points: Point[]; tone: string }) {
  return (
    <div className="space-y-2">
      <h3 className={`text-xs font-semibold ${tone}`}>{title}</h3>
      {points.length === 0 ? (
        <p className="text-xs text-slate-500">无</p>
      ) : (
        <ul className="space-y-2">
          {points.map((p, i) => (
            <li key={i} className="text-xs text-slate-700 leading-relaxed">
              <div className="font-medium text-slate-900">{p.title}</div>
              <div>{p.detail}</div>
              <div className="flex flex-wrap gap-1 mt-1">
                {p.refs.map((r) => (
                  <span
                    key={r}
                    className="px-1.5 py-0.5 rounded bg-slate-100 text-[11px] text-slate-600 font-mono"
                  >
                    {r}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AnalysisPanel({ scope }: { scope: AnalysisScope }) {
  const query = JSON.stringify(paramsOf(scope));
  const [state, setState] = useState<AnalysisState | null>(null);
  const [shown, setShown] = useState<Analysis | null>(null);
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  /** 当前范围；切换筛选后，旧范围迟到的结果不再显示。 */
  const currentQuery = useRef(query);
  currentQuery.current = query;
  /** 正在轮询的任务；切换范围或离开页面时停止轮询（任务在服务端继续执行完）。 */
  const pollRef = useRef<AbortController | null>(null);

  const load = async (forQuery: string): Promise<AnalysisState | null> => {
    try {
      const s = await listDashboardAnalyses(paramsOf(scope));
      if (currentQuery.current !== forQuery) return null;
      setState(s);
      setShown(s.latest);
      return s;
    } catch (err) {
      if (currentQuery.current !== forQuery) return null;
      setError(errorMessage(err, '加载分析失败'));
      return null;
    }
  };

  /** 跟进一个任务直到结束（执行中的轮询；已结束的直接给出结果或错误），结束后刷新最新分析。 */
  const follow = async (job: LongJob, forQuery: string) => {
    pollRef.current?.abort();
    const controller = new AbortController();
    pollRef.current = controller;
    setRunning(true);
    setError(null);
    setStage(job.progress ? stageText(job.progress) : '准备数据');
    try {
      await waitForJob<DashboardAnalysisRunResult>(job, {
        signal: controller.signal,
        onProgress: (p) => setStage(stageText(p)),
        onConnectionChange: (lost) => {
          if (lost) setStage('连接中断，正在重试');
        },
      });
      markJobSeen(job.id);
      if (currentQuery.current === forQuery) await load(forQuery);
    } catch (err) {
      if (controller.signal.aborted) return;
      markJobSeen(job.id);
      if (currentQuery.current === forQuery) setError(errorMessage(err, '分析未能生成'));
    } finally {
      if (pollRef.current === controller) {
        pollRef.current = null;
        setRunning(false);
        setStage(null);
      }
    }
  };

  useEffect(() => {
    setState(null);
    setShown(null);
    setError(null);
    setShowHistory(false);
    setRunning(false);
    setStage(null);
    let cancelled = false;
    void (async () => {
      const s = await load(query);
      if (!s || cancelled) return;
      // 找回本范围里自己最近一次分析：还在生成的接着显示进度；离开期间结束且没看过的补一次结果或错误
      try {
        const job = await findJobToResume('DASHBOARD_ANALYSIS', s.scopeKey);
        if (job && !cancelled && currentQuery.current === query) await follow(job, query);
      } catch {
        // 找不回任务不影响看板本身；下次打开再试
      }
    })();
    return () => {
      cancelled = true;
      pollRef.current?.abort();
      pollRef.current = null;
    };
  }, [query]);

  const run = async () => {
    const forQuery = query;
    setError(null);
    setRunning(true);
    setStage('准备数据');
    let job: LongJob;
    try {
      ({ job } = await startDashboardAnalysis({ scope }));
    } catch (err) {
      setRunning(false);
      setStage(null);
      if (currentQuery.current === forQuery) setError(errorMessage(err, '分析未能生成'));
      return;
    }
    if (currentQuery.current === forQuery) await follow(job, forQuery);
    else setRunning(false);
  };

  const openHistory = async (id: string) => {
    try {
      setShown(await getDashboardAnalysis(id));
    } catch (err) {
      setError(errorMessage(err, '加载分析失败'));
    }
  };

  const isLatest = shown && state?.latest && shown.id === state.latest.id;

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-violet-500" />
          <h2 className="text-sm font-semibold text-slate-900">决策简报</h2>
          {state && <span className="text-xs text-slate-400">· {state.scopeLabel}</span>}
        </div>
        <div className="flex items-center gap-2">
          {state && state.history.length > 0 && (
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs text-slate-700 hover:bg-slate-50"
            >
              <History className="w-3.5 h-3.5" /> 历史（{state.history.length}）
            </button>
          )}
          <button
            type="button"
            disabled={running || !state?.modelAvailable}
            onClick={() => void run()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-violet-600 text-white text-xs hover:bg-violet-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {running ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {running ? '分析中' : shown ? '重新生成' : '生成分析'}
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {state && !state.modelAvailable && (
          <p className="text-xs text-slate-500">请系统管理员启用模型后再生成分析。</p>
        )}
        {running && stage && <p className="text-xs text-violet-700">{stage}…</p>}
        {error && <Notice>{error}</Notice>}

        {showHistory && state && (
          <ul className="border border-slate-100 rounded-lg divide-y divide-slate-100">
            {state.history.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => void openHistory(h.id)}
                  className={`w-full text-left px-3 py-2 text-xs hover:bg-slate-50 ${shown?.id === h.id ? 'text-violet-700' : 'text-slate-700'}`}
                >
                  {formatDateTime(h.createdAt, { seconds: true })} · {h.modelName}
                </button>
              </li>
            ))}
          </ul>
        )}

        {shown ? (
          <div className="space-y-4">
            <div className="text-[11px] text-slate-500">
              基于 {formatDateTime(shown.createdAt, { seconds: true })} 的数据 · {shown.modelName}
            </div>
            {isLatest && state?.stale && (
              <Notice tone="warning">这份分析之后评审数据有变动，建议重新生成。</Notice>
            )}
            {!isLatest && (
              <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                正在查看历史分析。
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="rounded-lg bg-slate-50/80 border border-slate-100 p-3.5 space-y-1.5">
                <h3 className="text-xs font-semibold text-slate-800">核心结论</h3>
                <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                  {shown.output.summary}
                </p>
              </div>
              <div className="rounded-lg bg-red-50/40 border border-red-100/80 p-3.5">
                <PointList
                  title="共性短板与风险"
                  points={shown.output.findings}
                  tone="text-red-700"
                />
              </div>
              <div className="rounded-lg bg-amber-50/40 border border-amber-100/80 p-3.5">
                <PointList
                  title="管理决策建议"
                  points={shown.output.watchItems}
                  tone="text-amber-700"
                />
              </div>
            </div>
          </div>
        ) : (
          state &&
          !running && (
            <p className="text-xs text-slate-500">
              还没有分析。点「生成分析」，按当前范围读取评审结果生成概况、问题与建议关注。
            </p>
          )
        )}
      </div>
    </section>
  );
}
