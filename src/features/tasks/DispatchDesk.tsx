import { useEffect, useState } from 'react';
import { Send, Shuffle } from 'lucide-react';
import { listExperts, type ExpertListItem } from '../../api/experts.ts';
import { listExpertGroups, type ExpertGroupRow } from '../../api/expert-groups.ts';
import { FeedbackNotice } from '../../components/Notice.tsx';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import {
  activeTasks as activeTasksOf,
  avoidedPairs,
  candidateIdsForPreview,
  capText,
  clampPerProject,
  coverage as coverageOf,
  nameLookup,
  paramsFromForm,
  projectLabelLookup,
  shortProjects as shortProjectsOf,
  toggleExcluded,
  type DispatchParams,
  type TaskViewRow,
} from './dispatch/dispatch-draft.ts';
import { useDispatch } from './dispatch/useDispatch.ts';
import { DispatchPreviewPanel, DispatchTaskList } from './dispatch/DispatchParts.tsx';

/**
 * 评审分派台（DOC-02 §4.3 评审分派、§8.3）：组织方式完全由评审模型决定——
 * - 正式评审会（FORMAL_MEETING）：1 组专家评全部参评项目（支持从专家组一键带入或按人勾选），只检查兼任冲突；
 * - 专家组评审（EXPERT_GROUP）：必选一个专家组，按回避与兼任冲突规则为每个项目分派固定人数。
 * 评审分派中有项目开评即锁定，锁定后只能经「更换专家」调整。
 */

export function DispatchDesk({
  reviewId,
  closed,
  reviewMode,
  expertGroupId,
  savedParams,
  needsDispatchCount,
  onChanged,
}: {
  reviewId: string;
  closed: boolean;
  reviewMode?: 'EXPERT_GROUP' | 'FORMAL_MEETING' | null;
  expertGroupId?: string | null;
  /** 上次确认分派时的参数，重新分派时预填。 */
  savedParams: DispatchParams | null;
  needsDispatchCount: number;
  onChanged: () => void;
}) {
  const d = useDispatch(reviewId, onChanged);
  const isFormalMeeting = reviewMode === 'FORMAL_MEETING';
  const [selectedGroupId, setSelectedGroupId] = useState<string>(expertGroupId ?? '');
  const [groups, setGroups] = useState<ExpertGroupRow[]>([]);
  const [poolExperts, setPoolExperts] = useState<ExpertListItem[]>([]);
  const [pickedExperts, setPickedExperts] = useState<Set<string>>(new Set());
  const [perProject, setPerProject] = useState<number>(savedParams?.expertsPerProject ?? 3);
  const [cap, setCap] = useState<string>(savedParams ? capText(savedParams) : '');
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const { confirm: askConfirm, confirmDialog } = useConfirm();

  useEffect(() => {
    setSelectedGroupId(expertGroupId ?? '');
  }, [expertGroupId]);

  useEffect(() => {
    if (!savedParams) return;
    setPerProject(savedParams.expertsPerProject);
    setCap(capText(savedParams));
  }, [savedParams?.expertsPerProject, savedParams?.maxProjectsPerExpert]);

  useEffect(() => {
    if (closed) return;
    listExpertGroups()
      .then((r) => setGroups(r.expertGroups))
      .catch(() => setGroups([]));
    listExperts({ includeNonExperts: false })
      .then((r) => setPoolExperts(r.filter((u) => u.isExpert)))
      .catch(() => setPoolExperts([]));
  }, [closed]);

  /** 生成预案；按上次参数时先把表单改回上次的参数 */
  const runPreview = (opts?: { useSaved?: boolean }) => {
    if (!selectedGroupId) return;
    const useSaved = opts?.useSaved && savedParams;
    if (useSaved) {
      setPerProject(savedParams.expertsPerProject);
      setCap(capText(savedParams));
    }
    void d.runPreview(
      useSaved ? savedParams : paramsFromForm(perProject, cap),
      candidateIdsForPreview(d.roster, excluded),
      { expertGroupId: selectedGroupId },
    );
  };

  const togglePickedExpert = (userId: string) => {
    setPickedExperts((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const applyGroupToFormal = (groupId: string) => {
    const group = groups.find((g) => g.id === groupId);
    if (!group) return;
    const activeSet = new Set(poolExperts.map((u) => u.userId));
    setPickedExperts(new Set(group.memberIds.filter((id) => activeSet.has(id))));
  };

  const cancelTask = async (row: TaskViewRow) => {
    const who = row.assignee?.displayName ?? '该专家';
    const ok = await askConfirm({
      title: '取消评审分派',
      message: `取消「${who}」的评审分派？其中的项目需要重新分派。`,
      confirmLabel: '取消分派',
      danger: true,
    });
    if (ok) await d.cancelTask(row);
  };

  const activeTasks = activeTasksOf(d.tasks);
  const coverage = coverageOf(d.preview, d.draft);

  return (
    <section className="card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            评审分派（{activeTasks.length} 位专家）
          </h2>
          {reviewMode && (
            <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
              {isFormalMeeting ? '正式评审会 · 全体评全部项目' : '专家组评审 · 按项目分派'}
            </span>
          )}
        </div>
        {needsDispatchCount > 0 && !closed && (
          <span className="text-[11px] text-amber-700">
            {needsDispatchCount} 个未开评项目待分派专家
          </span>
        )}
      </div>

      <FeedbackNotice feedback={d.message} />

      <DispatchTaskList
        tasks={activeTasks}
        closed={closed}
        busy={d.busy}
        onCancel={(row) => void cancelTask(row)}
      />

      {!closed && (
        <div className="border-t border-slate-100 p-4 space-y-3 text-xs">
          {!reviewMode ? (
            <div className="text-slate-500">请先在上方「评审信息」中选定评审模型，再分派专家。</div>
          ) : isFormalMeeting ? (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-600">
                  正式评审会（1 组评全部项目，已选 {pickedExperts.size}{' '}
                  位；组织评审的业务管理员与参评项目的项目人员不能担任专家）：
                </span>
                {groups.length > 0 && (
                  <select
                    value=""
                    onChange={(e) => {
                      if (e.target.value) applyGroupToFormal(e.target.value);
                    }}
                    className="rounded border border-slate-300 px-2 py-1 bg-white text-[11px]"
                  >
                    <option value="">从专家组一键带入...</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}（{g.members.length} 人）
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {poolExperts.length === 0 ? (
                <div className="text-slate-400">暂无在库专家，请先在「专家库与专家组」中维护。</div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5">
                  {poolExperts.map((u) => (
                    <label
                      key={u.userId}
                      className="flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-1 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={pickedExperts.has(u.userId)}
                        onChange={() => togglePickedExpert(u.userId)}
                      />
                      <span className="truncate">{u.displayName}</span>
                    </label>
                  ))}
                </div>
              )}
              <button
                type="button"
                disabled={d.busy || pickedExperts.size === 0}
                onClick={() => void d.selectAllToAll([...pickedExperts])}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md btn-primary disabled:opacity-60"
              >
                <Send className="w-3.5 h-3.5" />
                确认挑选专家（全体评全部项目）
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <label className="block">
                  <span className="block text-[11px] font-medium text-slate-600 mb-1">
                    专家组（必选）
                  </span>
                  <select
                    value={selectedGroupId}
                    onChange={(e) => {
                      setSelectedGroupId(e.target.value);
                      setExcluded(new Set());
                    }}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 bg-white"
                  >
                    <option value="">请选择专家组</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}（{g.members.length} 人）
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="block text-[11px] font-medium text-slate-600 mb-1">
                    每个项目专家数
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={perProject}
                    onChange={(e) => setPerProject(clampPerProject(e.target.value))}
                    className="w-20 rounded-md border border-slate-300 px-2 py-1.5 tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="block text-[11px] font-medium text-slate-600 mb-1">
                    每位专家最多项目数（留空不限）
                  </span>
                  <input
                    type="number"
                    min={1}
                    value={cap}
                    onChange={(e) => setCap(e.target.value)}
                    className="w-24 rounded-md border border-slate-300 px-2 py-1.5 tabular-nums"
                  />
                </label>
                <button
                  type="button"
                  disabled={d.busy || !selectedGroupId}
                  onClick={() => runPreview()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100 disabled:opacity-60"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  {activeTasks.length > 0 ? '生成重新分派预案' : '生成分派预案'}
                </button>
                {savedParams && needsDispatchCount > 0 && (
                  <button
                    type="button"
                    disabled={d.busy || !selectedGroupId}
                    onClick={() => runPreview({ useSaved: true })}
                    className="px-3.5 py-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-60"
                  >
                    按上次参数重新分派
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                专家组评审按同行业、同部门、项目人员回避规则从所选专家组中为每个项目分派固定人数；只分派未开评的项目。确认前不会通知任何人。
              </p>

              {d.preview && (
                <DispatchPreviewPanel
                  preview={d.preview}
                  draft={d.draft}
                  roster={d.roster}
                  excluded={excluded}
                  shortProjects={shortProjectsOf(d.preview, coverage)}
                  coverage={coverage}
                  avoided={avoidedPairs(d.preview)}
                  busy={d.busy}
                  nameOf={nameLookup(d.roster, d.preview, d.tasks)}
                  projectLabel={projectLabelLookup(d.preview, d.tasks)}
                  onConfirm={() => void d.confirmPlan()}
                  onDiscard={d.discardPreview}
                  onRemoveProject={d.removeProject}
                  onAddProject={d.addProject}
                  onToggleCandidate={(userId, include) =>
                    setExcluded((prev) => toggleExcluded(prev, userId, include))
                  }
                />
              )}
            </>
          )}
        </div>
      )}
      {confirmDialog}
    </section>
  );
}
