import { useEffect, useRef, useState } from 'react';
import { History, Loader2, Sparkles } from 'lucide-react';
import { apiFetch, apiSsePost } from '../../lib/api.ts';
import { errorMessage, withTraceId } from '../../lib/errors.ts';

/**
 * v6 P4.6：看板 AI 增强分析面板（仅业务管理员）。整体视图按当前筛选、单项目视图按该项目生成。
 * 手动点「生成分析」，生成中显示进度；每次结果都保存，可查看历史；底层数据变动后提示可重新生成。
 * 没有启用的模型时按钮不可用。
 */

export type AnalysisScope =
  | { type: 'OVERVIEW'; batchId?: string; stageCode?: string; reviewId?: string }
  | { type: 'PROJECT'; projectId: string };

interface Point {
  title: string;
  detail: string;
  refs: string[];
}

interface Analysis {
  id: string;
  scopeLabel: string;
  output: { summary: string; findings: Point[]; watchItems: Point[] };
  modelName: string;
  createdAt: string;
}

interface AnalysisState {
  scopeLabel: string;
  modelAvailable: boolean;
  latest: Analysis | null;
  stale: boolean | null;
  history: Array<{ id: string; createdAt: string; modelName: string }>;
}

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

function formatTime(iso: string): string {
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN', { hour12: false });
}

function queryOf(scope: AnalysisScope): string {
  const params = new URLSearchParams({ scope: scope.type });
  if (scope.type === 'PROJECT') params.set('projectId', scope.projectId);
  else {
    if (scope.batchId) params.set('batchId', scope.batchId);
    if (scope.stageCode) params.set('stageCode', scope.stageCode);
    if (scope.reviewId) params.set('reviewId', scope.reviewId);
  }
  return params.toString();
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
  const query = queryOf(scope);
  const [state, setState] = useState<AnalysisState | null>(null);
  const [shown, setShown] = useState<Analysis | null>(null);
  const [running, setRunning] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  /** 当前范围；切换筛选后，旧范围迟到的结果不再显示。 */
  const currentQuery = useRef(query);
  currentQuery.current = query;

  const load = async (forQuery: string) => {
    try {
      const s = await apiFetch<AnalysisState>(`/dashboard/analyses?${forQuery}`);
      if (currentQuery.current !== forQuery) return;
      setState(s);
      setShown(s.latest);
    } catch (err) {
      if (currentQuery.current !== forQuery) return;
      setError(errorMessage(err, '加载分析失败'));
    }
  };

  useEffect(() => {
    setState(null);
    setShown(null);
    setError(null);
    setShowHistory(false);
    void load(query);
  }, [query]);

  const run = async () => {
    const forQuery = query;
    setRunning(true);
    setError(null);
    setStage('准备数据');
    try {
      await apiSsePost(
        '/dashboard/analyses',
        { scope },
        {
          onStage: (d) => setStage(stageText(d)),
          onDone: (d) => {
            if (currentQuery.current === forQuery) setShown(d.analysis as Analysis);
          },
          onError: (msg, traceId) => {
            if (currentQuery.current === forQuery) setError(withTraceId(msg, traceId));
          },
        },
      );
      await load(forQuery);
    } catch (err) {
      if (currentQuery.current === forQuery) {
        setError(errorMessage(err, '分析未能生成'));
      }
    } finally {
      setRunning(false);
      setStage(null);
    }
  };

  const openHistory = async (id: string) => {
    try {
      setShown(await apiFetch<Analysis>(`/dashboard/analyses/${id}`));
    } catch (err) {
      setError(errorMessage(err, '加载分析失败'));
    }
  };

  const isLatest = shown && state?.latest && shown.id === state.latest.id;

  return (
    <section className="bg-white border border-slate-200 rounded-xl">
      <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-800 inline-flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-violet-500" /> AI 分析
          </h2>
          {state && <div className="text-[11px] text-slate-500">{state.scopeLabel}</div>}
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
        {error && (
          <div className="p-2.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
            {error}
          </div>
        )}

        {showHistory && state && (
          <ul className="border border-slate-100 rounded-lg divide-y divide-slate-100">
            {state.history.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  onClick={() => void openHistory(h.id)}
                  className={`w-full text-left px-3 py-2 text-xs hover:bg-slate-50 ${shown?.id === h.id ? 'text-violet-700' : 'text-slate-700'}`}
                >
                  {formatTime(h.createdAt)} · {h.modelName}
                </button>
              </li>
            ))}
          </ul>
        )}

        {shown ? (
          <div className="space-y-4">
            <div className="text-[11px] text-slate-500">
              基于 {formatTime(shown.createdAt)} 的数据 · {shown.modelName}
            </div>
            {isLatest && state?.stale && (
              <div className="p-2.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800">
                这份分析之后评审数据有变动，建议重新生成。
              </div>
            )}
            {!isLatest && (
              <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                正在查看历史分析。
              </div>
            )}
            <p className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
              {shown.output.summary}
            </p>
            <div className="grid md:grid-cols-2 gap-4">
              <PointList title="问题或风险" points={shown.output.findings} tone="text-red-700" />
              <PointList title="建议关注" points={shown.output.watchItems} tone="text-amber-700" />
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
