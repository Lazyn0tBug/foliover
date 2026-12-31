import { formatDateTime } from '../../lib/api.ts';
import type {
  ProjectSetMetaTask,
  ProjectSetTask,
  ProjectSetTaskTree,
} from '../../api/project-tasks.ts';
import { MaterialListBlock } from './MaterialListBlock.tsx';
import { metaTaskLabel, metaTasksOf, isStructural } from './task-tree-form.ts';
import {
  TASK_PROGRESS_LABELS,
  metaTaskProgress,
  metaTaskWay,
  notifyText,
} from './progress-form.ts';

/** 面板上的操作，由任务树页面打开对应的视窗 */
export type PanelAction =
  | { kind: 'addMeta' }
  | { kind: 'editMeta'; meta: ProjectSetMetaTask }
  | { kind: 'deleteMeta'; meta: ProjectSetMetaTask }
  | { kind: 'completeMeta'; meta: ProjectSetMetaTask }
  | { kind: 'undoMeta'; meta: ProjectSetMetaTask; projectId: string | null }
  | { kind: 'completeProject'; projectId: string }
  | { kind: 'undoProject'; projectId: string }
  | { kind: 'removeProject'; projectId: string }
  | { kind: 'restoreProject'; projectId: string }
  | { kind: 'editList' }
  | { kind: 'publishList' };

const LINK = 'text-xs font-medium text-blue-600 hover:text-blue-700';
const DANGER = 'text-xs font-medium text-red-600 hover:text-red-700';

/**
 * 任务展开后：元任务（谁办、完成到哪里）、材料清单与各项目的任务项；清单发布后，
 * 各项目标出缺几项必需的材料（按项目的最新基线推出，只提示不拦截）。
 * 业务管理员的元任务在任务上办一次，项目人员的按项目办；专家与系统的在评审中完成，完成情况由评审推出。
 */
export function TaskProgressPanel({
  tree,
  task,
  canManage,
  canRun,
  kindNames,
  onAction,
}: {
  tree: ProjectSetTaskTree;
  task: ProjectSetTask;
  kindNames: ReadonlyMap<string, string>;
  /** 调整元任务、移出与放回项目 */
  canManage: boolean;
  /** 办理业务管理员的元任务、标记与撤回完成 */
  canRun: boolean;
  onAction: (a: PanelAction) => void;
}) {
  const metas = metaTasksOf(tree.metaTasks, task.id);
  const rows = tree.taskItems.filter((r) => r.taskId === task.id);
  const names = new Map(tree.projects.map((p) => [p.id, p.name]));
  const statuses = tree.projectStatuses[task.id] ?? {};
  const structural = isStructural(task);
  const list = tree.materialLists.find((l) => l.taskId === task.id);
  const gaps = tree.materialGaps[task.id] ?? {};

  return (
    <div className="space-y-3">
      {!structural && (
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="font-medium text-slate-600">办理步骤</span>
            {canManage && (
              <button type="button" className={LINK} onClick={() => onAction({ kind: 'addMeta' })}>
                增加步骤
              </button>
            )}
          </div>
          {metas.length === 0 ? (
            <p className="text-slate-400">暂无办理步骤</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
              {metas.map((m) => {
                const way = metaTaskWay(m);
                const { done, total } = metaTaskProgress(m, tree.progress, rows);
                const locked = tree.progress.some((p) => p.metaTaskId === m.id);
                const notify = notifyText(m);
                return (
                  <li key={m.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-1.5">
                    <div className="min-w-0 flex-1">
                      <span className="text-slate-800">{m.name}</span>
                      {m.isRequired && <span className="ml-1.5 text-amber-600">必要</span>}
                      <span className="ml-2 text-slate-400">{metaTaskLabel(m)}</span>
                      {notify && <div className="text-slate-400">{notify}</div>}
                      {way === 'PROJECT' && done.length > 0 && (
                        <div className="text-slate-500">
                          已完成：
                          {done.map((p, i) => (
                            <span key={p.id}>
                              {i > 0 && '、'}
                              {names.get(p.projectId ?? '') ?? '其他项目'}
                              {canRun && (
                                <button
                                  type="button"
                                  className={`ml-1 ${LINK}`}
                                  onClick={() =>
                                    onAction({ kind: 'undoMeta', meta: m, projectId: p.projectId })
                                  }
                                >
                                  撤回
                                </button>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="whitespace-nowrap text-right">
                      {way === 'REVIEW' &&
                        (m.actor === 'EXPERT' ? (
                          <span className="text-slate-600">
                            评审中 {done.length}/{total} 个项目
                          </span>
                        ) : done[0] ? (
                          <span className="text-emerald-700">
                            已完成 {formatDateTime(done[0].completedAt)}
                          </span>
                        ) : (
                          <span className="text-slate-400">在评审中完成</span>
                        ))}
                      {way === 'PROJECT' && (
                        <span className="text-slate-600">
                          {done.length}/{total} 个项目
                        </span>
                      )}
                      {way === 'TASK' &&
                        (done[0] ? (
                          <span className="text-emerald-700">
                            已完成 {formatDateTime(done[0].completedAt)}
                            {canRun && (
                              <button
                                type="button"
                                className={`ml-2 ${LINK}`}
                                onClick={() =>
                                  onAction({ kind: 'undoMeta', meta: m, projectId: null })
                                }
                              >
                                撤回
                              </button>
                            )}
                          </span>
                        ) : (
                          canRun && (
                            <button
                              type="button"
                              className={LINK}
                              onClick={() => onAction({ kind: 'completeMeta', meta: m })}
                            >
                              办理
                            </button>
                          )
                        ))}
                      {way === 'PROJECT' && canRun && total > done.length && (
                        <button
                          type="button"
                          className={`ml-2 ${LINK}`}
                          onClick={() => onAction({ kind: 'completeMeta', meta: m })}
                        >
                          代办
                        </button>
                      )}
                      {canManage && !locked && (
                        <>
                          <button
                            type="button"
                            className={`ml-3 ${LINK}`}
                            onClick={() => onAction({ kind: 'editMeta', meta: m })}
                          >
                            修改
                          </button>
                          <button
                            type="button"
                            className={`ml-2 ${DANGER}`}
                            onClick={() => onAction({ kind: 'deleteMeta', meta: m })}
                          >
                            删除
                          </button>
                        </>
                      )}
                      {canManage && locked && (
                        <button
                          type="button"
                          className={`ml-3 ${LINK}`}
                          onClick={() => onAction({ kind: 'editMeta', meta: m })}
                        >
                          {m.isRequired ? '改为不必要' : '改为必要'}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {list && (
        <MaterialListBlock
          list={list}
          metas={metas}
          kindNames={kindNames}
          canManage={canManage}
          canRun={canRun}
          onEdit={() => onAction({ kind: 'editList' })}
          onPublish={() => onAction({ kind: 'publishList' })}
        />
      )}

      <div>
        <div className="mb-1 font-medium text-slate-600">
          {structural ? '各项目（由下级任务推出）' : '各项目'}
        </div>
        {tree.projects.length === 0 ? (
          <p className="text-slate-400">项目集里还没有项目</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
            {tree.projects.map((p) => {
              const st = statuses[p.id];
              if (!st) return null;
              const row = rows.find((r) => r.projectId === p.id);
              const missing = gaps[p.id] ?? [];
              return (
                <li key={p.id} className="flex items-center gap-3 px-3 py-1.5">
                  <span className="min-w-0 flex-1 text-slate-800">
                    {p.name}
                    {row?.removedReason && (
                      <span className="ml-2 text-slate-400">移出原因：{row.removedReason}</span>
                    )}
                  </span>
                  <span
                    className={
                      st === 'DONE'
                        ? 'text-emerald-700'
                        : st === 'REMOVED'
                          ? 'text-slate-400'
                          : 'text-slate-600'
                    }
                  >
                    {TASK_PROGRESS_LABELS[st]}
                  </span>
                  {missing.length > 0 && (
                    <span
                      className="whitespace-nowrap text-red-600"
                      title={`缺：${missing.map((m) => m.name).join('、')}`}
                    >
                      缺 {missing.length} 项
                    </span>
                  )}
                  {!structural && (
                    <span className="whitespace-nowrap">
                      {canRun && (st === 'READY' || st === 'IN_PROGRESS') && (
                        <button
                          type="button"
                          className={LINK}
                          onClick={() => onAction({ kind: 'completeProject', projectId: p.id })}
                        >
                          标记完成
                        </button>
                      )}
                      {canRun && st === 'DONE' && (
                        <button
                          type="button"
                          className={LINK}
                          onClick={() => onAction({ kind: 'undoProject', projectId: p.id })}
                        >
                          撤回完成
                        </button>
                      )}
                      {canManage && st !== 'DONE' && st !== 'REMOVED' && (
                        <button
                          type="button"
                          className={`ml-3 ${DANGER}`}
                          onClick={() => onAction({ kind: 'removeProject', projectId: p.id })}
                        >
                          移出
                        </button>
                      )}
                      {canManage && st === 'REMOVED' && (
                        <button
                          type="button"
                          className={LINK}
                          onClick={() => onAction({ kind: 'restoreProject', projectId: p.id })}
                        >
                          放回
                        </button>
                      )}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
