import { useEffect, useState } from 'react';
import { Cpu, Plus } from 'lucide-react';
import * as admin from '../../../api/admin.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { formatDateTime } from '../../../lib/api.ts';
import { FeedbackNotice, type Feedback } from '../../../components/Notice.tsx';
import { useConfirm } from '../../../components/ConfirmDialog.tsx';
import {
  MODEL_KEY_REENTER_MESSAGE,
  modelKeyMustBeReentered,
} from '../../../../packages/domain/src/common/model-endpoint.ts';

type ModelRow = admin.ModelConfig;

type ModelForm = {
  displayName: string;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  timeoutSec: string;
};

const EMPTY_MODEL_FORM: ModelForm = {
  displayName: '',
  baseUrl: 'https://api.openai.com/v1',
  modelName: '',
  apiKey: '',
  timeoutSec: '60',
};

/** 本應用使用的模型：一份按優先順序的清單，第 1 個啟用中的是主模型，其餘依序備用。 */
export function ModelsTab() {
  const [models, setModels] = useState<ModelRow[]>([]);
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [form, setForm] = useState<ModelForm>(EMPTY_MODEL_FORM);
  /** 正在修改的模型原来的接口地址：改了地址就要重填密钥（新建时为 null）。 */
  const [savedBaseUrl, setSavedBaseUrl] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [banner, setBanner] = useState<Feedback | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  const loadData = async () => {
    setModels(await admin.listModels());
  };

  useEffect(() => {
    void loadData();
  }, []);

  const run = async (id: string | null, action: () => Promise<string | void>) => {
    setBusyId(id);
    try {
      const message = await action();
      if (message) setBanner({ type: 'info', text: message });
      await loadData();
    } catch (err) {
      setBanner({ type: 'err', text: errorMessage(err, '操作失败') });
    } finally {
      setBusyId(null);
    }
  };

  const activeIds = models.filter((m) => m.isActive).map((m) => m.id);
  const roleOf = (m: ModelRow) => {
    if (!m.isActive) return { text: '已停用', cls: 'bg-slate-100 text-slate-500' };
    const index = activeIds.indexOf(m.id);
    return index === 0
      ? { text: '主模型', cls: 'bg-blue-600 text-white' }
      : { text: `备用 ${index}`, cls: 'bg-blue-50 text-blue-700' };
  };

  const startCreate = () => {
    setForm(EMPTY_MODEL_FORM);
    setSavedBaseUrl(null);
    setEditingId('new');
  };

  const startEdit = (m: ModelRow) => {
    setForm({
      displayName: m.displayName,
      baseUrl: m.baseUrl,
      modelName: m.modelName,
      apiKey: '',
      timeoutSec: String(Math.round(m.timeoutMs / 1000)),
    });
    setSavedBaseUrl(m.baseUrl);
    setEditingId(m.id);
  };

  // 新建一定要填密钥；修改时只有换了接口地址才要重填。
  const keyRequired =
    editingId === 'new' ||
    (savedBaseUrl !== null && modelKeyMustBeReentered(savedBaseUrl, form.baseUrl));

  const saveForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (keyRequired && !form.apiKey.trim()) {
      setBanner({ type: 'err', text: MODEL_KEY_REENTER_MESSAGE });
      return;
    }
    const payload = {
      displayName: form.displayName,
      baseUrl: form.baseUrl,
      modelName: form.modelName,
      timeoutMs: Math.max(1, Number(form.timeoutSec) || 60) * 1000,
      ...(form.apiKey ? { apiKey: form.apiKey } : {}),
    };
    void run(editingId, async () => {
      if (editingId === 'new') {
        await admin.createModel({ ...payload, apiKey: form.apiKey });
        setEditingId(null);
        return `已添加模型「${form.displayName}」，排在最后。`;
      }
      if (editingId) await admin.updateModel(editingId, payload);
      setEditingId(null);
      return `已保存模型「${form.displayName}」。`;
    });
  };

  const move = (index: number, delta: -1 | 1) => {
    const ids = models.map((m) => m.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    void run(null, async () => {
      await admin.reorderModels({ orderedIds: ids });
    });
  };

  const toggleActive = (m: ModelRow) =>
    run(m.id, async () => {
      await admin.updateModel(m.id, { isActive: !m.isActive });
      return `模型「${m.displayName}」已${m.isActive ? '停用' : '启用'}。`;
    });

  const testModel = (m: ModelRow) =>
    run(m.id, async () => {
      const res = await admin.testModel(m.id);
      return `「${m.displayName}」连通性 ${res.status}（${res.latencyMs} ms）：${res.diagnosticMessage}`;
    });

  const deleteModel = async (m: ModelRow) => {
    const ok = await confirm({
      title: '删除模型',
      message: `确定删除模型「${m.displayName}」？删除后无法恢复。`,
      confirmLabel: '删除',
      danger: true,
    });
    if (!ok) return;
    void run(m.id, async () => {
      await admin.deleteModel(m.id);
      return `已删除模型「${m.displayName}」。`;
    });
  };

  const field = (
    key: keyof ModelForm,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement> = {},
  ) => (
    <div>
      <label className="block text-slate-600 mb-1">{label}</label>
      <input
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
        {...props}
      />
    </div>
  );

  const editor = (
    <form
      onSubmit={saveForm}
      className="p-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-6 gap-3 text-xs items-end"
    >
      {field('displayName', '名称', { required: true, placeholder: '内网 Qwen-72B' })}
      <div className="md:col-span-2">
        {field('baseUrl', '接口地址（OpenAI 兼容）', {
          required: true,
          className: 'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono',
        })}
      </div>
      {field('modelName', '模型标识', {
        required: true,
        placeholder: 'qwen2.5-72b-instruct',
        className: 'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono',
      })}
      {field(
        'apiKey',
        editingId === 'new'
          ? 'API Key'
          : keyRequired
            ? 'API Key（地址已改，须重新填写）'
            : 'API Key（留空不变）',
        {
          type: 'password',
          required: keyRequired,
          className: 'w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono',
        },
      )}
      <div className="flex gap-1.5 items-end">
        <div className="w-20">
          {field('timeoutSec', '超时（秒）', { type: 'number', min: 1, max: 600 })}
        </div>
        <button
          type="submit"
          className="px-3 py-1.5 rounded bg-slate-900 text-white whitespace-nowrap"
        >
          保存
        </button>
        <button
          type="button"
          onClick={() => setEditingId(null)}
          className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-600 whitespace-nowrap"
        >
          取消
        </button>
      </div>
    </form>
  );

  const btn =
    'px-2.5 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap disabled:opacity-40';

  return (
    <div className="space-y-4">
      <FeedbackNotice feedback={banner} />

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-blue-600" />
              <h2 className="text-sm font-semibold text-slate-900">本应用使用的模型</h2>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              按顺序调用：先用主模型，失败或超时就依次换备用模型；都不可用时改用离线解析。
            </p>
          </div>
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            添加模型
          </button>
        </div>

        {editingId === 'new' && editor}

        {models.length === 0 && editingId !== 'new' && (
          <div className="px-5 py-6 text-xs text-slate-500">
            还没有模型。添加后，第一个启用的模型就是主模型。
          </div>
        )}

        <div className="divide-y divide-slate-100">
          {models.map((m, index) => {
            const role = roleOf(m);
            if (editingId === m.id) return <div key={m.id}>{editor}</div>;
            return (
              <div
                key={m.id}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs"
              >
                <div className="flex items-center gap-3">
                  <div className="flex flex-col">
                    <button
                      type="button"
                      aria-label="上移"
                      disabled={index === 0 || busyId !== null}
                      onClick={() => move(index, -1)}
                      className="px-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      aria-label="下移"
                      disabled={index === models.length - 1 || busyId !== null}
                      onClick={() => move(index, 1)}
                      className="px-1 text-slate-500 hover:text-slate-900 disabled:opacity-30"
                    >
                      ▼
                    </button>
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${role.cls}`}>
                        {role.text}
                      </span>
                      <span className="font-semibold text-slate-900">{m.displayName}</span>
                      {m.lastTestStatus && (
                        <span
                          className={`font-mono text-[11px] ${m.lastTestStatus === 'OK' ? 'text-emerald-700' : 'text-red-600'}`}
                        >
                          {m.lastTestStatus === 'OK' ? '连通' : '不通'} {m.lastTestLatencyMs ?? 0}ms
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {m.modelName} · {m.baseUrl} · key={m.apiKeyMask}
                    </div>
                    <CallHealth model={m} />
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === m.id}
                    onClick={() => testModel(m)}
                    className={btn}
                  >
                    {busyId === m.id ? '处理中...' : '测试'}
                  </button>
                  <button type="button" onClick={() => startEdit(m)} className={btn}>
                    编辑
                  </button>
                  <button
                    type="button"
                    disabled={busyId === m.id}
                    onClick={() => toggleActive(m)}
                    className={btn}
                  >
                    {m.isActive ? '停用' : '启用'}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === m.id}
                    onClick={() => void deleteModel(m)}
                    className="px-2.5 py-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50 whitespace-nowrap disabled:opacity-40"
                  >
                    删除
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
      {confirmDialog}
    </div>
  );
}

/**
 * 智能体最近调用这个模型的结果：连续失败时标红并给出最近一次的原因，
 * 方便判断要不要换主模型、检查密钥或调大超时；从没调用过时不显示。
 */
function CallHealth({ model }: { model: ModelRow }) {
  if (model.consecutiveCallFailures > 0 && model.lastCallFailedAt) {
    return (
      <div className="text-[11px] text-red-600">
        最近调用失败（连续 {model.consecutiveCallFailures} 次，
        {formatDateTime(model.lastCallFailedAt)}）：{model.lastCallError ?? '原因未记录'}
      </div>
    );
  }
  if (model.lastCallOkAt) {
    return (
      <div className="text-[11px] text-emerald-700">
        最近调用正常：{formatDateTime(model.lastCallOkAt)}
      </div>
    );
  }
  return null;
}
