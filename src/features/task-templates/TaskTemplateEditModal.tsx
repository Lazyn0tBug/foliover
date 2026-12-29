import { useState } from 'react';
import {
  createTaskTemplate,
  updateTaskTemplate,
  type MaterialSet,
  type MetaTaskTemplate,
  type ReviewModel,
  type TaskTemplate,
} from '../../api/templates.ts';
import type { RubricModel } from '../../api/rubrics.ts';
import { errorMessage } from '../../lib/errors.ts';
import { Modal } from '../../components/Modal.tsx';
import { Notice } from '../../components/Notice.tsx';
import {
  CHECK_KIND_LABELS,
  CREATABLE_TASK_KINDS,
  TASK_KIND_LABELS,
  carriesMetaTasks,
  draftOf,
  draftToBody,
  emptyDraft,
  isFixedTemplate,
  isPhasedKind,
  parentOptions,
  predecessorOptions,
  presetDraftsOf,
  type TaskTemplateDraft,
} from './task-template-form.ts';
import { PresetMetaTasksEditor } from './PresetMetaTasksEditor.tsx';
import type { PresetMetaTask } from '../../../packages/domain/src/tasks/meta-task-templates.ts';

const LABEL = 'block text-xs font-medium text-slate-700 mb-1';
const INPUT = 'w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm';

/** 新增或修改任务模板。修改只影响之后新建的项目集。 */
export function TaskTemplateEditModal({
  template,
  parentCode,
  templates,
  reviewModels,
  rubrics,
  materialSets,
  metaTasks,
  commonFlow,
  onClose,
  onSaved,
}: {
  /** 为空即新增 */
  template: TaskTemplate | null;
  /** 新增时预选的上级 */
  parentCode: string | null;
  templates: TaskTemplate[];
  reviewModels: ReviewModel[];
  rubrics: RubricModel[];
  materialSets: MaterialSet[];
  metaTasks: MetaTaskTemplate[];
  /** 评审通用流程的预设元任务 */
  commonFlow: PresetMetaTask[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<TaskTemplateDraft>(
    template ? draftOf(template) : emptyDraft(parentCode ?? ''),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<TaskTemplateDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const fixed = template !== null && isFixedTemplate(template);
  const parents = parentOptions(templates, template?.code ?? null);
  const children = template
    ? templates.filter((t) => t.parentCode === template.code && t.isActive)
    : [];
  const selectableSets = materialSets.filter(
    (m) => m.isActive || m.code === template?.defaultMaterialSetCode,
  );
  const activeModels = reviewModels.filter(
    (m) => m.isActive || m.id === template?.defaultReviewModelId,
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const body = draftToBody(draft);
      if (template) await updateTaskTemplate(template.code, body);
      else await createTaskTemplate({ code: draft.code.trim().toUpperCase(), ...body });
      onSaved();
    } catch (err) {
      setError(errorMessage(err, '保存任务模板失败'));
    } finally {
      setSaving(false);
    }
  };

  const phased = isPhasedKind(draft.taskKind);

  const predecessors = predecessorOptions(
    templates,
    template?.code ?? null,
    draft.parentCode,
    draft.predecessorCodes,
  );
  const togglePredecessor = (code: string, on: boolean) =>
    setDraft((d) => ({
      ...d,
      predecessorCodes: on
        ? [...d.predecessorCodes, code]
        : d.predecessorCodes.filter((c) => c !== code),
    }));

  const toggleExit = (code: string, on: boolean) =>
    setDraft((d) => ({
      ...d,
      exitCodes: on ? [...d.exitCodes, code] : d.exitCodes.filter((c) => c !== code),
    }));

  return (
    <Modal
      title={template ? `修改任务模板 · ${template.code}` : '新增任务模板'}
      size="lg"
      onClose={onClose}
      closeDisabled={saving}
    >
      {error && <Notice>{error}</Notice>}
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          {!template && (
            <div>
              <label className={LABEL}>编码</label>
              <input
                required
                value={draft.code}
                onChange={(e) => set({ code: e.target.value.toUpperCase() })}
                placeholder="例如 TECH_PLAN_CHECK"
                className={`${INPUT} font-mono`}
              />
            </div>
          )}
          <div className={template ? 'col-span-2' : ''}>
            <label className={LABEL}>名称</label>
            <input
              required
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
              className={INPUT}
            />
          </div>
          <div>
            <label className={LABEL}>种类</label>
            {fixed ? (
              <div className="text-sm py-1.5">{TASK_KIND_LABELS[draft.taskKind]}（固定）</div>
            ) : (
              <select
                value={draft.taskKind}
                onChange={(e) => set({ taskKind: e.target.value as TaskTemplateDraft['taskKind'] })}
                className={`${INPUT} bg-white`}
              >
                {CREATABLE_TASK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {TASK_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <label className={LABEL}>上级</label>
            {fixed ? (
              <div className="text-sm py-1.5">
                {templates.find((t) => t.code === draft.parentCode)?.name ?? '—'}（固定）
              </div>
            ) : (
              <select
                required
                value={draft.parentCode}
                onChange={(e) => set({ parentCode: e.target.value })}
                className={`${INPUT} bg-white`}
              >
                <option value="">请选择</option>
                {parents.map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.name}（{t.code}）
                  </option>
                ))}
              </select>
            )}
          </div>
          {draft.taskKind !== 'MANAGEMENT' && (
            <div>
              <label className={LABEL}>次序</label>
              <input
                type="number"
                min={1}
                max={999}
                required
                value={draft.sortOrder}
                onChange={(e) => set({ sortOrder: e.target.value })}
                className={INPUT}
              />
              <p className="mt-1 text-[11px] text-slate-400">次序相同的同时进行，只作提示</p>
            </div>
          )}
          {draft.taskKind === 'CHECK' && (
            <div>
              <label className={LABEL}>检查种类</label>
              <select
                required
                value={draft.checkKind}
                onChange={(e) =>
                  set({ checkKind: e.target.value as TaskTemplateDraft['checkKind'] })
                }
                className={`${INPUT} bg-white`}
              >
                <option value="">请选择</option>
                {Object.entries(CHECK_KIND_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {draft.taskKind === 'CONFIRM' && (
          <div>
            <label className={LABEL}>登记项（一行一个）</label>
            <textarea
              required
              rows={3}
              value={draft.confirmOptionsText}
              onChange={(e) => set({ confirmOptionsText: e.target.value })}
              placeholder={'已立项\n未立项'}
              className={INPUT}
            />
          </div>
        )}

        {draft.taskKind === 'STAGE' && (
          <div>
            <label className={LABEL}>结束点：这些任务都完成，环节即完成</label>
            {children.length === 0 ? (
              <p className="text-xs text-slate-400">本环节下还没有启用的任务</p>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                {children.map((c) => (
                  <label key={c.code} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={draft.exitCodes.includes(c.code)}
                      onChange={(e) => toggleExit(c.code, e.target.checked)}
                    />
                    {c.name}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.isRequired}
            onChange={(e) => set({ isRequired: e.target.checked })}
          />
          必要：项目集里复制出的任务要先改为不必要才能废弃
        </label>

        {!isFixedTemplate({ taskKind: draft.taskKind }) && (
          <div>
            <label className={LABEL}>前置任务：这些任务没有完成，本任务不能开始</label>
            {predecessors.length === 0 ? (
              <p className="text-xs text-slate-400">没有可选的任务</p>
            ) : (
              <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                {predecessors.map((c) => (
                  <label key={c.code} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={draft.predecessorCodes.includes(c.code)}
                      onChange={(e) => togglePredecessor(c.code, e.target.checked)}
                    />
                    {c.name}
                    {c.isActive ? '' : '（已停用）'}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        {!isFixedTemplate({ taskKind: draft.taskKind }) && (
          <div>
            <label className={LABEL}>默认材料集</label>
            <select
              value={draft.defaultMaterialSetCode}
              onChange={(e) => set({ defaultMaterialSetCode: e.target.value })}
              className={`${INPUT} bg-white`}
            >
              <option value="">不要求提交材料</option>
              {selectableSets.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.name}
                  {m.isActive ? '' : '（已停用）'}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">
              创建项目集时，任务按它复制出自己的材料清单，之后在项目集里调整、发布。
            </p>
          </div>
        )}

        {draft.taskKind === 'REVIEW' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={LABEL}>默认评审模型</label>
              <select
                value={draft.defaultReviewModelId}
                onChange={(e) => set({ defaultReviewModelId: e.target.value })}
                className={`${INPUT} bg-white`}
              >
                <option value="">不设默认</option>
                {activeModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.isActive ? '' : '（已停用）'}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL}>默认评分模型</label>
              <select
                value={draft.defaultRubricId}
                onChange={(e) => set({ defaultRubricId: e.target.value })}
                className={`${INPUT} bg-white`}
              >
                <option value="">不设默认</option>
                {rubrics.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}（{r.code}）
                  </option>
                ))}
              </select>
            </div>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.allowLateJoin}
                onChange={(e) => set({ allowLateJoin: e.target.checked })}
              />
              评审进行中可以加入项目（一般只给立项评审）
            </label>
          </div>
        )}

        {carriesMetaTasks(draft.taskKind) && (
          <div>
            <label className={LABEL}>
              预设元任务{phased ? '（评审与检查分准备、实施、确认三段，次序相同的同时进行）' : ''}
            </label>
            {draft.taskKind === 'REVIEW' && (
              <label className="flex items-center gap-2 text-sm mb-2">
                <input
                  type="checkbox"
                  checked={draft.usesCommonFlow}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      usesCommonFlow: e.target.checked,
                      // 改为自订时从通用流程复制一份，在此基础上调整
                      presetMetaTasks: e.target.checked ? [] : presetDraftsOf(commonFlow),
                    }))
                  }
                />
                沿用评审通用流程（通用流程改了，这个评审随之改变）
              </label>
            )}
            {draft.taskKind === 'REVIEW' && draft.usesCommonFlow ? (
              <PresetMetaTasksEditor
                presets={presetDraftsOf(commonFlow)}
                phased
                metaTasks={metaTasks}
                readOnly
              />
            ) : (
              <PresetMetaTasksEditor
                presets={draft.presetMetaTasks}
                phased={phased}
                metaTasks={metaTasks}
                onChange={(next) => set({ presetMetaTasks: next })}
              />
            )}
          </div>
        )}

        {!fixed && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.isActive}
              onChange={(e) => set({ isActive: e.target.checked })}
            />
            启用
          </label>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
