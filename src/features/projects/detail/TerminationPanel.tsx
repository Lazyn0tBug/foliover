import { useEffect, useState } from 'react';
import { Ban } from 'lucide-react';
import * as confirmationsApi from '../../../api/confirmations.ts';
import { listProjectMaterials } from '../../../api/materials.ts';
import type { ProjectDetail } from '../../../api/projects.ts';
import {
  MaterialPickModal,
  type PickableMaterial,
} from '../../../components/MaterialPickModal.tsx';
import { Notice } from '../../../components/Notice.tsx';
import { formatDateTime } from '../../../lib/api.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { canRegisterTermination } from './project-detail.ts';

/**
 * 研发中止：业务管理员根据评审意见与规则判断，决定中止的在这里登记（原因必填，可附本项目的资料）；
 * 登记错了可以撤销。登记与撤销的记录都保留。
 */
export function TerminationPanel({
  projectId,
  progress,
  canManage,
  onChanged,
}: {
  projectId: string;
  progress: ProjectDetail['progress'];
  canManage: boolean;
  onChanged: () => Promise<void>;
}) {
  const [data, setData] = useState<confirmationsApi.ProjectTerminations | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'register' | 'revoke' | null>(null);
  const [materials, setMaterials] = useState<PickableMaterial[]>([]);

  const load = async () => {
    try {
      setData(await confirmationsApi.listProjectTerminations(projectId));
    } catch (err) {
      setError(errorMessage(err, '读取研发中止登记失败'));
    }
  };
  useEffect(() => {
    void load();
  }, [projectId]);

  const openRegister = async () => {
    setError(null);
    try {
      const list = await listProjectMaterials(projectId);
      setMaterials(
        list.groups.flatMap((g) =>
          g.copies.map((c) => ({
            id: c.latest.id,
            title: c.latest.title,
            kindName: g.kindName,
            versionNo: c.latest.versionNo,
          })),
        ),
      );
      setDialog('register');
    } catch (err) {
      setError(errorMessage(err, '读取项目材料失败'));
    }
  };

  const after = async () => {
    setDialog(null);
    await Promise.all([load(), onChanged()]);
  };

  const records = data?.records ?? [];
  const canRegister = canManage && !data?.terminated && canRegisterTermination(progress);
  if (!canRegister && !data?.terminated && records.length === 0 && !error) return null;

  return (
    <section className="card overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">研发中止</h2>
          <p className="text-[11px] text-slate-500 mt-0.5">
            评审结果不决定结局。业务管理员根据评审意见与规则判断，决定中止的在这里登记：筹备中的那一次作废，没有结论的评审项关闭，项目不再进入之后开始的任务。
          </p>
        </div>
        {canRegister && (
          <button
            type="button"
            onClick={() => void openRegister()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-xs font-medium text-red-700 hover:bg-red-100"
          >
            <Ban className="w-3.5 h-3.5" /> 登记研发中止
          </button>
        )}
        {canManage && data?.terminated && (
          <button
            type="button"
            onClick={() => setDialog('revoke')}
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            撤销研发中止
          </button>
        )}
      </div>
      {error && <Notice>{error}</Notice>}
      {records.length > 0 && (
        <ul className="divide-y divide-slate-100 text-xs">
          {records.map((r) => (
            <li
              key={r.id}
              className={`px-5 py-3 space-y-0.5 ${r.superseded ? 'text-slate-400' : ''}`}
            >
              <div className="font-medium">
                {r.result === 'TERMINATED' ? '登记研发中止' : '撤销研发中止'}
                <span className="font-normal">
                  {' '}
                  · {r.registeredByName ?? '—'} · {formatDateTime(r.registeredAt)}
                  {r.superseded && '（已撤销）'}
                </span>
              </div>
              {r.note && <div>原因：{r.note}</div>}
              {r.materials.length > 0 && (
                <div>
                  依据资料：
                  {r.materials.map((m) => `${m.title}（第 ${m.versionNo} 版）`).join('、')}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {dialog === 'register' && (
        <MaterialPickModal
          title="登记研发中止"
          description="登记后，筹备中的那一次自动作废，没有结论的评审项关闭，项目不再进入之后开始的任务。有一次正在打分时先不能登记。登记错了可以撤销。"
          materials={materials}
          textLabel="中止原因"
          textRequired
          confirmText="登记研发中止"
          danger
          onClose={() => setDialog(null)}
          onConfirm={async ({ materialIds, text }) => {
            await confirmationsApi.registerTermination(projectId, { reason: text, materialIds });
            await after();
          }}
        />
      )}
      {dialog === 'revoke' && (
        <MaterialPickModal
          title="撤销研发中止"
          description="撤销后，关闭的评审项按其评审重新推出状态，移出的任务把本项目放回。原登记保留为已撤销。"
          materials={[]}
          textLabel="撤销原因"
          textRequired
          confirmText="撤销"
          onClose={() => setDialog(null)}
          onConfirm={async ({ text }) => {
            await confirmationsApi.revokeTermination(projectId, { reason: text });
            await after();
          }}
        />
      )}
    </section>
  );
}
