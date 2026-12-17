import { RotateCcw } from 'lucide-react';
import { DownloadButton } from '../../../components/DownloadButton.tsx';
import { formatDateTime } from '../../../lib/api.ts';
import * as executionsApi from '../../../api/executions.ts';
import type { ActivityExecution } from '../../../api/executions.ts';
import { EXECUTION_LIFECYCLE_META, EXECUTION_OUTCOME_META } from '../../../lib/labels.ts';
import {
  branchCounts,
  executionActions,
  expertsLine,
  parentsWithActiveChild,
  rubricItemCount,
  type ViewerCaps,
} from './activity-branch.ts';

type RevokeHandler = (exec: ActivityExecution, isAbort: boolean) => void;

/** 分支链表执行时间线：主链与撤回旁枝，每个节点带当前用户能做的操作 */
export function ExecutionTimeline({
  executions,
  viewer,
  onNavigate,
  onRevoke,
}: {
  executions: ActivityExecution[];
  viewer: ViewerCaps;
  onNavigate: (route: string) => void;
  onRevoke: RevokeHandler;
}) {
  const counts = branchCounts(executions);
  const activeParents = parentsWithActiveChild(executions);
  const executionById = new Map(executions.map((e) => [e.id, e]));
  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">分支链表执行时间线</h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            撤回操作为只追加旁枝（isRevoked=true，不消耗重评次数）；仅允许撤回当前主链末端节点或打分中节点
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500">
          总节点 {counts.total} · 主链 {counts.main} · 撤回旁枝 {counts.revoked}
        </span>
      </div>

      {executions.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">
          尚未创建评审执行节点。点击右上角「创建筹备评审节点」开始编排评分表与专家组。
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {executions.map((exec) => (
            <ExecutionNodeRow
              key={exec.id}
              exec={exec}
              parent={
                exec.parentExecutionId ? executionById.get(exec.parentExecutionId) : undefined
              }
              actions={executionActions(exec, viewer, activeParents)}
              scoreBlind={viewer.scoreBlind}
              onNavigate={onNavigate}
              onRevoke={onRevoke}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function ExecutionNodeRow({
  exec,
  parent,
  actions,
  scoreBlind,
  onNavigate,
  onRevoke,
}: {
  exec: ActivityExecution;
  parent: ActivityExecution | undefined;
  actions: ReturnType<typeof executionActions>;
  scoreBlind: boolean;
  onNavigate: (route: string) => void;
  onRevoke: RevokeHandler;
}) {
  const lifeMeta = EXECUTION_LIFECYCLE_META[exec.lifecycleStatus] ?? {
    label: exec.lifecycleStatus,
    tone: 'text-slate-600',
  };
  const outMeta = exec.outcome ? EXECUTION_OUTCOME_META[exec.outcome] : null;
  const experts = expertsLine(exec.experts);
  return (
    <div
      className={`p-5 flex flex-wrap items-start justify-between gap-4 ${
        exec.isRevoked ? 'bg-slate-50/70' : 'bg-white'
      }`}
    >
      <div className="space-y-2 min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="font-mono font-semibold text-slate-900">
            D{exec.depth} · 分枝 #{exec.sequenceNo}
          </span>
          <span className="text-slate-400">
            {parent ? `承接自 D${parent.depth}#${parent.sequenceNo}` : '初始根节点'}
          </span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className={`font-medium ${lifeMeta.tone}`}>{lifeMeta.label}</span>
          {outMeta && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className={`font-medium ${outMeta.tone}`}>{outMeta.label}</span>
            </>
          )}
          {exec.isRevoked && (
            <span className="font-medium text-slate-500">· 已撤回作废（不计次旁枝）</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
          <span>
            评分条目数：
            {rubricItemCount(exec)} 项
          </span>
          <span>本轮上限：{exec.scoreCap ?? '不设上限'}</span>
          {!scoreBlind && exec.finalScore !== null && exec.finalScore !== undefined && (
            <span className="font-mono font-semibold text-slate-900">
              总分 {exec.totalScore ?? '—'} → 最终 {exec.finalScore} 分
              {exec.isCapped ? '（按本轮上限截断）' : ''}
            </span>
          )}
          <span className="text-slate-400 font-mono">创建于 {formatDateTime(exec.createdAt)}</span>
        </div>

        <div className="text-xs text-slate-600">
          分配专家（{experts.activeCount} 位）：{experts.text}
        </div>

        {exec.revokeReason && (
          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 inline-block">
            撤回 / 中止原因：{exec.revokeReason}
          </div>
        )}
        {exec.summaryComment && !scoreBlind && (
          <div className="text-xs text-slate-600">综合结论：{exec.summaryComment}</div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
        {actions.score && (
          <button
            type="button"
            onClick={() => onNavigate(`/executions/${exec.id}/score`)}
            className="px-3 py-1.5 rounded bg-blue-600 text-white font-medium hover:bg-blue-700"
          >
            去独立打分
          </button>
        )}

        {actions.manage && (
          <button
            type="button"
            onClick={() => onNavigate(`/executions/${exec.id}/manage`)}
            className="px-3 py-1.5 rounded border border-blue-200 bg-blue-50 text-blue-700 font-medium hover:bg-blue-100"
          >
            进度监控与出分
          </button>
        )}

        {actions.viewResult && (
          <>
            <button
              type="button"
              onClick={() => onNavigate(`/executions/${exec.id}/result`)}
              className="px-3 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              查看结果明细
            </button>
            {actions.exportResult && (
              <DownloadButton
                path={executionsApi.executionExportPath(exec.id)}
                fallbackName="评审结果.xlsx"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                .xlsx
              </DownloadButton>
            )}
          </>
        )}

        {actions.abort && (
          <button
            type="button"
            onClick={() => onRevoke(exec, true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 中止并撤回
          </button>
        )}

        {actions.leafRevoke && (
          <button
            type="button"
            onClick={() => onRevoke(exec, false)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-200 text-red-700 hover:bg-red-50"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 末端撤回作废
          </button>
        )}
      </div>
    </div>
  );
}
