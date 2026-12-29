import type { ProjectSetMaterialList, ProjectSetMetaTask } from '../../api/project-tasks.ts';
import { formatDateTime } from '../../lib/api.ts';
import { MATERIAL_SUBMITTER_LABELS } from '../material-catalog/material-form.ts';

const LINK = 'text-xs font-medium text-blue-600 hover:text-blue-700';

/**
 * 任务展开后的材料清单：发布状态与条目。业务管理员可以修改；有「发布材料清单」元任务的，
 * 办理它即发布，没有的在这里直接发布。编辑中的清单只有业务管理员看得到。
 */
export function MaterialListBlock({
  list,
  metas,
  kindNames,
  canManage,
  canRun,
  onEdit,
  onPublish,
}: {
  list: ProjectSetMaterialList;
  metas: readonly ProjectSetMetaTask[];
  kindNames: ReadonlyMap<string, string>;
  canManage: boolean;
  canRun: boolean;
  onEdit: () => void;
  onPublish: () => void;
}) {
  const publisher = metas.find((m) => m.materialRole === 'PUBLISH_LIST');
  const published = list.status === 'PUBLISHED';
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-x-3">
        <span className="font-medium text-slate-600">材料清单</span>
        {published ? (
          <span className="text-emerald-700">已发布 {formatDateTime(list.publishedAt)}</span>
        ) : (
          <span className="text-amber-700">
            编辑中，发布后项目人员才看得到
            {publisher && `；办理「${publisher.name}」即发布`}
          </span>
        )}
        <span className="ml-auto whitespace-nowrap">
          {canManage && (
            <button type="button" className={LINK} onClick={onEdit}>
              修改清单
            </button>
          )}
          {canRun && !published && !publisher && (
            <button type="button" className={`ml-3 ${LINK}`} onClick={onPublish}>
              发布
            </button>
          )}
        </span>
      </div>
      {list.entries.length === 0 ? (
        <p className="text-slate-400">清单还没有条目</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
          {list.entries.map((e, i) => (
            <li key={`${e.materialKindCode}:${i}`} className="flex flex-wrap gap-x-3 px-3 py-1.5">
              <span className="text-slate-800">
                {kindNames.get(e.materialKindCode) ?? e.materialKindCode}
              </span>
              <span className="text-slate-500">{MATERIAL_SUBMITTER_LABELS[e.submitter]}提交</span>
              <span className={e.required ? 'text-slate-700' : 'text-slate-400'}>
                {e.required ? '必需' : '选交'}
              </span>
              {e.note && <span className="text-slate-400">{e.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
