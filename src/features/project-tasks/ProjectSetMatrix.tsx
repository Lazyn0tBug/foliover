import { useMemo } from 'react';
import { ArrowRight } from 'lucide-react';
import type { TaskItemProgress } from '../../../packages/domain/src/tasks/progress.ts';
import type { ProjectSetTask, ProjectSetTaskTree } from '../../api/project-tasks.ts';
import { StatusBadge, type StatusTone } from '../../components/StatusBadge.tsx';
import { progressText } from './progress-form.ts';

function cellStatusMeta(status: TaskItemProgress | undefined): {
  label: string;
  tone: StatusTone;
} {
  switch (status) {
    case 'DONE':
      return { label: '已完成', tone: 'success' };
    case 'IN_PROGRESS':
      return { label: '进行中', tone: 'primary' };
    case 'READY':
      return { label: '待办理', tone: 'warn' };
    case 'WAITING':
      return { label: '未开始', tone: 'neutral' };
    case 'REMOVED':
    default:
      return { label: '不参与', tone: 'neutral' };
  }
}

export function ProjectSetMatrix({
  tree,
  orderedRows,
  onOpenTask,
  onNavigate,
}: {
  tree: ProjectSetTaskTree;
  orderedRows: Array<{ task: ProjectSetTask; depth: number }>;
  onOpenTask: (taskId: string) => void;
  onNavigate: (path: string) => void;
}) {
  const focusProjects = useMemo(() => {
    return tree.projects
      .map((p) => {
        let completed = 0;
        let inProgress = 0;
        let activeTotal = 0;
        let currentTaskName: string | null = null;
        for (const { task } of orderedRows) {
          const st = tree.projectStatuses[task.id]?.[p.id];
          if (!st || st === 'REMOVED') continue;
          activeTotal += 1;
          if (st === 'DONE') completed += 1;
          else if (st === 'IN_PROGRESS' || st === 'READY') {
            inProgress += 1;
            if (!currentTaskName) currentTaskName = task.name;
          }
        }
        return { project: p, completed, inProgress, activeTotal, currentTaskName };
      })
      .sort((a, b) => b.inProgress - a.inProgress || a.completed - b.completed)
      .slice(0, 4);
  }, [tree, orderedRows]);

  return (
    <div className="space-y-4">
      {focusProjects.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {focusProjects.map(({ project, completed, inProgress, activeTotal, currentTaskName }) => (
            <button
              key={project.id}
              type="button"
              onClick={() => onNavigate(`/projects/${project.id}`)}
              className="bg-white border border-slate-200 rounded-xl p-3.5 text-left hover:border-blue-300 transition-colors space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {project.name}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">{project.projectCode}</div>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                  {completed}/{activeTotal}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 truncate">
                  {currentTaskName
                    ? `当前：${currentTaskName}`
                    : inProgress === 0 && completed === activeTotal && activeTotal > 0
                      ? '全部任务已完成'
                      : '待启动'}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />
              </div>
            </button>
          ))}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        {tree.projects.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">本项目集暂无项目</div>
        ) : (
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left font-medium px-4 py-2.5 sticky left-0 bg-slate-50 z-10 min-w-[180px]">
                  项目
                </th>
                {orderedRows.map(({ task }) => (
                  <th key={task.id} className="text-left font-medium px-3 py-2.5 min-w-[120px]">
                    <button
                      type="button"
                      onClick={() => onOpenTask(task.id)}
                      className="text-left hover:text-blue-700 transition-colors"
                    >
                      <div className="font-semibold text-slate-800">{task.name}</div>
                      <div className="text-[11px] font-normal text-slate-400 tabular-nums mt-0.5">
                        {progressText(tree.summaries[task.id])}
                      </div>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tree.projects.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3 sticky left-0 bg-white z-10">
                    <button
                      type="button"
                      onClick={() => onNavigate(`/projects/${p.id}`)}
                      className="text-left group"
                    >
                      <div className="font-medium text-slate-900 group-hover:text-blue-700">
                        {p.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-400">{p.projectCode}</div>
                    </button>
                  </td>
                  {orderedRows.map(({ task }) => {
                    const st = tree.projectStatuses[task.id]?.[p.id];
                    const meta = cellStatusMeta(st);
                    return (
                      <td key={task.id} className="px-3 py-3">
                        <button
                          type="button"
                          onClick={() => onOpenTask(task.id)}
                          className="hover:opacity-80 transition-opacity"
                          title={`查看「${task.name}」办理情况`}
                        >
                          <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
