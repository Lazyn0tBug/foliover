import { useEffect, useState } from 'react';
import { listMyTaskTodos, type TaskTodoGroup } from '../../api/project-tasks.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Notice } from '../../components/Notice.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card.tsx';
import { CompleteMetaTaskModal } from '../project-tasks/TaskActionModals.tsx';

type Item = TaskTodoGroup['items'][number];
type Requirement = NonNullable<Item['requirements']>[number];

/** 清单条目的提交情况：已交、缺（必需）、选交、不适用 */
function requirementState(r: Requirement): { text: string; className: string } {
  if (r.notApplicable) return { text: '不适用', className: 'text-slate-400' };
  if (r.submitted) return { text: '已交', className: 'text-emerald-700' };
  return r.required
    ? { text: '缺', className: 'text-red-600' }
    : { text: '选交', className: 'text-slate-500' };
}

/**
 * 我的任务待办，按任务分组：业务管理员看业务管理员的元任务，项目人员看本人所在项目的，
 * 一个人在多个项目里时按项目分开列。点「办理」完成这一项。
 * 按材料清单提交的，列出清单各条目在本项目的提交情况，并可去项目材料页提交。
 */
export function TaskTodoCard({ onNavigate }: { onNavigate: (route: string) => void }) {
  const [groups, setGroups] = useState<TaskTodoGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doing, setDoing] = useState<{ group: TaskTodoGroup; item: Item } | null>(null);

  const load = async () => {
    try {
      setGroups(await listMyTaskTodos());
    } catch (err) {
      setError(errorMessage(err, '加载任务待办失败'));
    }
  };
  useEffect(() => {
    void load();
  }, []);

  if (!groups || groups.length === 0) return error ? <Notice>{error}</Notice> : null;
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">我的任务待办</CardTitle>
          <span className="text-xs font-mono tabular-nums text-slate-500">{count} 项</span>
        </div>
      </CardHeader>
      <CardContent className="pt-0 space-y-3">
        {error && <Notice>{error}</Notice>}
        {groups.map((g) => (
          <div key={g.taskId}>
            <button
              type="button"
              onClick={() => onNavigate(`/project-sets/${g.projectSetId}/tasks`)}
              className="text-sm font-medium text-slate-900 hover:text-blue-700"
            >
              {g.taskName}
              <span className="ml-2 text-xs font-normal text-slate-500">{g.projectSetName}</span>
            </button>
            <ul className="mt-1 ml-4 space-y-1">
              {g.items.map((it) => (
                <li key={`${it.metaTaskId}:${it.projectId ?? ''}`} className="text-sm">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-800">{it.name}</span>
                    {it.projectName && (
                      <span className="text-xs text-slate-500">{it.projectName}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setDoing({ group: g, item: it })}
                      className="ml-auto text-xs font-medium text-blue-600 hover:text-blue-700"
                    >
                      办理
                    </button>
                  </div>
                  {it.materialRole === 'SUBMIT_BY_LIST' && it.projectId && (
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                      {it.requirements === null ? (
                        <span className="text-slate-400">材料清单还没有发布</span>
                      ) : (
                        it.requirements.map((r, i) => {
                          const st = requirementState(r);
                          return (
                            <span key={`${r.materialKindCode}:${i}`} title={r.note ?? undefined}>
                              <span className="text-slate-600">{r.name}</span>
                              <span className={`ml-1 ${st.className}`}>{st.text}</span>
                            </span>
                          );
                        })
                      )}
                      <button
                        type="button"
                        onClick={() => onNavigate(`/projects/${it.projectId}/materials`)}
                        className="font-medium text-blue-600 hover:text-blue-700"
                      >
                        去提交
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </CardContent>
      {doing && (
        <CompleteMetaTaskModal
          projectSetId={doing.group.projectSetId}
          taskId={doing.group.taskId}
          meta={{
            id: doing.item.metaTaskId,
            name: doing.item.name,
            completionMode: doing.item.completionMode,
            provides: doing.item.provides,
            materialRole: doing.item.materialRole,
          }}
          projects={
            doing.item.projectId
              ? [{ id: doing.item.projectId, name: doing.item.projectName ?? '' }]
              : []
          }
          onClose={() => setDoing(null)}
          onSaved={() => {
            setDoing(null);
            void load();
          }}
        />
      )}
    </Card>
  );
}
