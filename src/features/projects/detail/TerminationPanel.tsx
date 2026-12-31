import { useEffect, useState } from 'react';
import * as confirmationsApi from '../../../api/confirmations.ts';
import { listProjectMaterials } from '../../../api/materials.ts';
import type { ProjectDetail } from '../../../api/projects.ts';
import {
  MaterialPickModal,
  type PickableMaterial,
} from '../../../components/MaterialPickModal.tsx';
import { Notice } from '../../../components/Notice.tsx';
import { StatusBadge } from '../../../components/StatusBadge.tsx';
import { formatDateTime } from '../../../lib/api.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { canRegisterTermination } from './project-detail.ts';

/**
 * 研发中止记录与登记弹窗（DOC-10 P7）：
 * 正常在研项目不在页面显眼处展示「登记研发中止」卡片，登记入口收进页头「···」菜单；
 * 仅在项目已登记研发中止（或存在历史记录/错误）时展示只读记录条。
 */
export function TerminationPanel({
  projectId,
  progress,
  canManage,
  registerSignal,
  onCanRegisterChange,
  onChanged,
}: {
  projectId: string;
  progress: ProjectDetail['progress'];
  canManage: boolean;
  /** 页头「···」菜单触发递增，用于打开登记弹窗 */
  registerSignal: number;
  onCanRegisterChange?: (canReg: boolean) => void;
  onChanged: () => Promise<void>;
}) {
  const [data, setData] = useState<confirmationsApi.ProjectTerminations | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'register' | null>(null);
  const [materials, setMaterials] = useState<PickableMaterial[]>([]);

  const load = async (isActive?: () => boolean) => {
    try {
      const res = await confirmationsApi.listProjectTerminations(projectId);
      if (!isActive || isActive()) setData(res);
    } catch (err) {
      if (!isActive || isActive()) setError(errorMessage(err, '读取研发中止记录失败'));
    }
  };

  useEffect(() => {
    let active = true;
    void load(() => active);
    return () => {
      active = false;
    };
  }, [projectId]);

  const records = data?.records ?? [];
  const canRegister = canManage && !data?.terminated && canRegisterTermination(progress);

  useEffect(() => {
    onCanRegisterChange?.(canRegister);
  }, [canRegister, onCanRegisterChange]);

  useEffect(() => {
    if (registerSignal === 0 || !canRegister) return;
    let active = true;
    setError(null);
    void listProjectMaterials(projectId)
      .then((list) => {
        if (!active) return;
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
      })
      .catch((err) => {
        if (active) setError(errorMessage(err, '读取项目材料失败'));
      });
    return () => {
      active = false;
    };
  }, [registerSignal, canRegister, projectId]);

  const after = async () => {
    setDialog(null);
    await Promise.all([load(), onChanged()]);
  };

  return (
    <>
      {(data?.terminated || records.length > 0 || error) && (
        <section className="bg-white border border-red-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 bg-red-50/60 border-b border-red-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">研发中止记录</h2>
              {data?.terminated && <StatusBadge tone="danger">已中止</StatusBadge>}
            </div>
          </div>
          {error && (
            <div className="p-4">
              <Notice>{error}</Notice>
            </div>
          )}
          {records.length > 0 && (
            <ul className="divide-y divide-slate-100 text-xs">
              {records.map((r) => (
                <li
                  key={r.id}
                  className={`px-5 py-3 space-y-0.5 ${r.superseded ? 'text-slate-400' : 'text-slate-700'}`}
                >
                  <div className="font-medium text-slate-900">
                    {r.result === 'TERMINATED' ? '登记研发中止' : '撤销研发中止'}
                    <span className="font-normal text-slate-500">
                      {' '}
                      · {r.registeredByName ?? '—'} · {formatDateTime(r.registeredAt)}
                      {r.superseded && '（已撤销）'}
                    </span>
                  </div>
                  {r.note && <div>原因：{r.note}</div>}
                  {r.materials.length > 0 && (
                    <div className="text-slate-500">
                      依据资料：
                      {r.materials.map((m) => `${m.title}（第 ${m.versionNo} 版）`).join('、')}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {dialog === 'register' && (
        <MaterialPickModal
          title="登记研发中止"
          description="登记后，准备中的评审轮次自动作废，未结项评审关闭，项目不再进入后续任务。登记后不可撤销，请确认无误后再提交。"
          materials={materials}
          textLabel="中止原因"
          textRequired
          confirmText="确认登记研发中止"
          danger
          onClose={() => setDialog(null)}
          onConfirm={async ({ materialIds, text }) => {
            await confirmationsApi.registerTermination(projectId, { reason: text, materialIds });
            await after();
          }}
        />
      )}
    </>
  );
}
