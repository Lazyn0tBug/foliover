import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Info, Upload } from 'lucide-react';
import { useConfirm } from '../../components/ConfirmDialog.tsx';
import { DownloadButton } from '../../components/DownloadButton.tsx';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { PageHeader } from '../../components/ui/page-header.tsx';
import { formatDateTime } from '../../lib/api.ts';
import { errorMessage } from '../../lib/errors.ts';
import {
  listProjectMaterials,
  materialFilePath,
  removeMaterial,
  type MaterialCopy,
  type MaterialVersion,
  type ProjectMaterials,
} from '../../api/materials.ts';
import { MaterialUploadModal } from './MaterialUploadModal.tsx';
import { formatFileSize, versionLabel } from './material-view.ts';

type Updating = MaterialCopy & { kindName: string };

/**
 * 项目材料：按材料分组，每份资料显示最新版本，可展开历次版本；提交（新增一份或更新某一份）、
 * 清理与下载。本应用只托管资料，评审在线下进行，始终以最新版本为准。
 */
export function ProjectMaterialsView({
  projectId,
  onBack,
}: {
  projectId: string;
  onBack: () => void;
}) {
  const [data, setData] = useState<ProjectMaterials | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [adding, setAdding] = useState(false);
  const [updating, setUpdating] = useState<Updating | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const { confirm, confirmDialog } = useConfirm();

  useEffect(() => {
    const ac = new AbortController();
    listProjectMaterials(projectId, { signal: ac.signal })
      .then(setData)
      .catch((err) => {
        if (!ac.signal.aborted) setFeedback({ type: 'err', text: errorMessage(err, '读取失败') });
      });
    return () => ac.abort();
  }, [projectId]);

  const remove = async (v: MaterialVersion, whole: boolean, title: string) => {
    const ok = await confirm({
      title: whole ? '清理这份资料' : '清理这个版本',
      message: whole
        ? `清理「${title}」的全部版本，文件一并删除，不能恢复。确认清理？`
        : `清理「${title}」的第 ${v.versionNo} 版，文件一并删除，不能恢复；清理的是最新版本时，上一个版本成为最新。确认清理？`,
      confirmLabel: '清理',
      danger: true,
    });
    if (!ok) return;
    try {
      setData(await removeMaterial(projectId, v.id, { scope: whole ? 'COPY' : 'VERSION' }));
      setFeedback({
        type: 'ok',
        text: `已清理「${title}」${whole ? '' : `的第 ${v.versionNo} 版`}`,
      });
    } catch (err) {
      setFeedback({ type: 'err', text: errorMessage(err, '清理失败') });
    }
  };

  const toggle = (seriesId: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(seriesId)) next.delete(seriesId);
      else next.add(seriesId);
      return next;
    });

  const saved = (next: ProjectMaterials, text: string) => {
    setData(next);
    setAdding(false);
    setUpdating(null);
    setFeedback({ type: 'ok', text });
  };

  const versionCells = (v: MaterialVersion, canSubmit: boolean, title: string, whole: boolean) => (
    <>
      <td className="px-3 py-2 text-slate-600 break-words">
        {v.form === 'LINK' ? (
          <a
            href={v.url ?? '#'}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 break-all"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            {v.url}
          </a>
        ) : (
          <span>
            {v.fileName}
            <span className="ml-1 text-slate-400">{formatFileSize(v.fileSize)}</span>
          </span>
        )}
        {v.note && <div className="text-[11px] text-slate-400">{v.note}</div>}
      </td>
      <td className="px-3 py-2 text-slate-500">
        {v.uploadedByName ?? '—'} · {formatDateTime(v.uploadedAt)}
      </td>
      <td className="px-3 py-2 text-right whitespace-nowrap space-x-3">
        {v.form === 'FILE' && (
          <DownloadButton
            path={materialFilePath(projectId, v.id)}
            fallbackName={v.fileName ?? 'material'}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
          >
            下载
          </DownloadButton>
        )}
        {canSubmit && (
          <button
            type="button"
            onClick={() => void remove(v, whole, title)}
            className="text-xs font-medium text-red-600 hover:text-red-700"
          >
            {whole ? '清理整份' : '清理此版'}
          </button>
        )}
      </td>
    </>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        compact
        backLabel="返回项目"
        onBack={onBack}
        title={data ? `项目材料 · ${data.project.name}` : '项目材料'}
        subtitle={data?.project.projectCode}
      />
      <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
        <div>
          材料归属项目，按材料归类。每份资料可以不断更新，旧版本保留；分册就新增一份。
          评审在线下进行，始终以每份资料的最新版本为准。
        </div>
      </div>
      <FeedbackNotice feedback={feedback} />
      {data && data.canManage && data.submittableKinds.length > 0 && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-xs font-medium text-white hover:bg-blue-700"
        >
          <Upload className="w-3.5 h-3.5" />
          提交资料
        </button>
      )}
      {!data ? (
        <section className="card p-8 text-center text-xs text-slate-400">
          正在读取项目材料...
        </section>
      ) : data.groups.length === 0 ? (
        <section className="card p-8 text-center text-xs text-slate-400">
          还没有提交任何资料
        </section>
      ) : (
        data.groups.map((g) => (
          <section key={g.kindCode} className="card overflow-x-auto">
            <div className="px-4 py-2.5 flex items-center gap-2 border-b border-slate-100">
              <h2 className="text-sm font-semibold text-slate-900">{g.kindName}</h2>
              {g.tags.map((t) => (
                <span
                  key={t}
                  className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500"
                >
                  {t}
                </span>
              ))}
              <span className="text-[11px] text-slate-400">{g.copies.length} 份</span>
            </div>
            <table className="w-full table-fixed text-xs">
              <colgroup>
                <col className="w-64" />
                <col />
                <col className="w-72" />
                <col className="w-36" />
              </colgroup>
              <tbody className="divide-y divide-slate-100">
                {g.copies.map((c) => {
                  const expanded = open.has(c.seriesId);
                  return [
                    <tr key={c.seriesId}>
                      <td className="px-4 py-2 break-words">
                        <button
                          type="button"
                          onClick={() => toggle(c.seriesId)}
                          className="inline-flex items-center gap-1 text-left font-medium text-slate-900"
                          disabled={c.versions.length < 2}
                        >
                          {c.versions.length > 1 &&
                            (expanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            ))}
                          {c.latest.title}
                        </button>
                        <div className="text-[11px] text-slate-400">
                          {versionLabel(c.latest.versionNo, c.versions.length)}
                          {g.canSubmit && (
                            <button
                              type="button"
                              onClick={() => setUpdating({ ...c, kindName: g.kindName })}
                              className="ml-2 font-medium text-blue-600 hover:text-blue-700"
                            >
                              更新
                            </button>
                          )}
                        </div>
                      </td>
                      {versionCells(c.latest, g.canSubmit, c.latest.title, true)}
                    </tr>,
                    ...(expanded
                      ? c.versions.slice(1).map((v) => (
                          <tr key={v.id} className="bg-slate-50/60">
                            <td className="px-4 py-2 pl-9 text-slate-500">第 {v.versionNo} 版</td>
                            {versionCells(v, g.canSubmit, c.latest.title, false)}
                          </tr>
                        ))
                      : []),
                  ];
                })}
              </tbody>
            </table>
          </section>
        ))
      )}
      {data && (adding || updating) && (
        <MaterialUploadModal
          projectId={projectId}
          data={data}
          copy={updating ?? undefined}
          onClose={() => {
            setAdding(false);
            setUpdating(null);
          }}
          onSaved={(next) =>
            saved(next, updating ? `已提交「${updating.latest.title}」的新版本` : '已提交资料')
          }
        />
      )}
      {confirmDialog}
    </div>
  );
}
