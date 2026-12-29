import { ExternalLink, FileText, Link2 } from 'lucide-react';
import type { MaterialRef } from '../../../../packages/domain/src/research/types.ts';
import {
  CONFIRM_BASIS_LABELS,
  REVIEW_MODE_LABELS,
  REVIEW_NATURE_LABELS,
} from '../../../../packages/domain/src/review/review-models.ts';
import type { ActivityDetail } from '../../../api/executions.ts';
import { ACTIVITY_STATUS_META } from '../../../lib/labels.ts';

/** 前置依赖提示：未通过时说明只能筹备、不能发起打分 */
export function DependencyNotice({
  dependencyActivity,
  onNavigate,
}: {
  dependencyActivity: NonNullable<ActivityDetail['dependencyActivity']>;
  onNavigate: (route: string) => void;
}) {
  return (
    <div
      className={`p-3.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-3 ${
        dependencyActivity.status === 'PASSED'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : 'border-amber-300 bg-amber-50 text-amber-900'
      }`}
    >
      <div className="flex items-center gap-2">
        <Link2 className="w-4 h-4 shrink-0" />
        <span>
          本活动声明了前置依赖：
          <span className="font-semibold">{dependencyActivity.title}</span>（当前状态：
          {ACTIVITY_STATUS_META[dependencyActivity.status]?.label ?? dependencyActivity.status}
          ）。
          {dependencyActivity.status !== 'PASSED' &&
            '前置活动通过前，可创建并编辑筹备节点，但无法点击「正式发起打分」。'}
        </span>
      </div>
      <button
        type="button"
        onClick={() => onNavigate(`/activities/${dependencyActivity.id}`)}
        className="underline font-medium shrink-0"
      >
        查看前置活动
      </button>
    </div>
  );
}

/** 活动材料定义：线上外链与线下材料说明 */
export function MaterialsPanel({ materials }: { materials: readonly MaterialRef[] }) {
  return (
    <section className="lg:col-span-2 card overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">
          活动材料定义（{materials.length} 份）
        </h2>
        <span className="text-[11px] text-slate-500">
          区分线上外链与线下材料说明，启动时固化快照
        </span>
      </div>
      {materials.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500">未登记评审材料</div>
      ) : (
        <div className="divide-y divide-slate-100">
          {materials.map((m) => (
            <div key={m.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5 min-w-0">
                <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <div className="font-medium text-slate-900">
                    {m.title}
                    {m.versionTag && (
                      <span className="ml-2 font-mono text-slate-400">{m.versionTag}</span>
                    )}
                  </div>
                  {m.description && <div className="text-slate-500">{m.description}</div>}
                </div>
              </div>
              {m.isOnline && m.onlineUrl ? (
                <a
                  href={m.onlineUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-blue-200 text-blue-700 hover:bg-blue-50 shrink-0"
                >
                  <ExternalLink className="w-3 h-3" /> 线上访问
                </a>
              ) : (
                <span className="text-[11px] text-slate-500 shrink-0">
                  线下材料（isOnline=false）
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** 评审规则：评审按所选评审模型进行，开评时记下 */
export function ReviewRulePanel({ rule }: { rule: ActivityDetail['reviewRule'] }) {
  if (!rule) return null;
  const caps =
    rule.maxRounds === null
      ? []
      : Array.from({ length: rule.maxRounds }, (_, i) => rule.scoreCaps[i] ?? null);
  return (
    <section className="card p-5 space-y-3 text-xs">
      <h2 className="text-sm font-semibold text-slate-900">评审规则</h2>
      <div className="space-y-1.5 text-slate-600">
        <div>
          评审模型：
          <span className="font-medium text-slate-900">{rule.reviewModelName || '—'}</span>
          <span className="ml-1 text-slate-400">
            {rule.frozen ? '（开评时已记下）' : '（按评审模型当前内容）'}
          </span>
        </div>
        <div>
          性质与组织方式：
          <span className="font-medium text-slate-900">
            {REVIEW_NATURE_LABELS[rule.nature]} · {REVIEW_MODE_LABELS[rule.reviewMode]}
          </span>
        </div>
        {rule.maxRounds === null ? (
          <div>
            次数与分数上限：
            <span className="font-medium text-slate-900">
              不限次数，不设上限；没有通过可以再评，不决定项目的环节与结局
            </span>
          </div>
        ) : (
          <>
            <div>
              最多次数：
              <span className="font-mono font-medium text-slate-900">{rule.maxRounds} 次</span>
            </div>
            <div>
              各次分数上限：
              <span className="font-mono font-medium text-slate-900">
                {caps.map((c) => (c === null ? '满分' : `${c}`)).join(' → ')}
              </span>
            </div>
          </>
        )}
        <div>
          确认依据：
          <span className="font-medium text-slate-900">
            {CONFIRM_BASIS_LABELS[rule.confirmBasis]}
          </span>
        </div>
      </div>
    </section>
  );
}
