import { useEffect, useState } from 'react';
import { apiFetch } from '../../../lib/api.ts';

export function ConfigsDictsTab() {
  const [configs, setConfigs] = useState<any[]>([]);
  const [depts, setDepts] = useState<any[]>([]);
  const [industries, setIndustries] = useState<any[]>([]);
  const [dictType, setDictType] = useState<'DEPT' | 'INDUSTRY'>('DEPT');
  const [dictCode, setDictCode] = useState('');
  const [dictLabel, setDictLabel] = useState('');
  const [banner, setBanner] = useState<string | null>(null);

  const loadData = async () => {
    const [cData, dData, iData] = await Promise.all([
      apiFetch<any[]>('/admin/configs'),
      apiFetch<any[]>('/dicts/DEPT?includeInactive=true'),
      apiFetch<any[]>('/dicts/INDUSTRY?includeInactive=true'),
    ]);
    setConfigs(cData);
    setDepts(dData);
    setIndustries(iData);
  };

  useEffect(() => {
    void loadData();
  }, []);

  const saveConfig = async (key: string, rawVal: string) => {
    let parsed: unknown = rawVal;
    try {
      parsed = JSON.parse(rawVal);
    } catch {
      parsed = rawVal;
    }
    await apiFetch(`/admin/configs/${encodeURIComponent(key)}`, {
      method: 'PUT',
      body: JSON.stringify({ value: parsed }),
    });
    setBanner(`系统参数 ${key} 已更新。`);
    await loadData();
  };

  const addDict = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/admin/dicts', {
      method: 'POST',
      body: JSON.stringify({ dictType, dictCode, dictLabel, isActive: true }),
    });
    setDictCode('');
    setDictLabel('');
    setBanner('字典项已保存。');
    await loadData();
  };

  return (
    <div className="space-y-6">
      {banner && (
        <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-800">
          {banner}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">系统运行参数 (sys_config)</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {configs.map((c) => (
            <ConfigRow key={c.configKey} config={c} onSave={(v) => saveConfig(c.configKey, v)} />
          ))}
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">部门与行业字典管理</h2>
        <form onSubmit={addDict} className="flex flex-wrap items-end gap-3 text-xs">
          <select
            value={dictType}
            onChange={(e) => setDictType(e.target.value as any)}
            className="rounded border border-slate-300 px-3 py-1.5 bg-white"
          >
            <option value="DEPT">部门字典 (DEPT)</option>
            <option value="INDUSTRY">行业字典 (INDUSTRY)</option>
          </select>
          <input
            required
            value={dictCode}
            onChange={(e) => setDictCode(e.target.value)}
            placeholder="编码如 IND_HEALTH"
            className="rounded border border-slate-300 px-3 py-1.5 font-mono w-44"
          />
          <input
            required
            value={dictLabel}
            onChange={(e) => setDictLabel(e.target.value)}
            placeholder="显示名称"
            className="rounded border border-slate-300 px-3 py-1.5 w-48"
          />
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded bg-blue-600 text-white font-medium whitespace-nowrap"
          >
            新增 / 更新字典项
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {[
            { title: '部门列表 (DEPT)', items: depts },
            { title: '行业列表（用于专家回避匹配）', items: industries },
          ].map((grp) => (
            <div key={grp.title} className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-medium text-slate-700">
                {grp.title}
              </div>
              <div className="divide-y divide-slate-100">
                {grp.items.map((it) => (
                  <div key={it.id} className="px-4 py-2 flex items-center justify-between">
                    <span>{it.label}</span>
                    <span className="font-mono text-slate-500">{it.code}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function ConfigRow({ config, onSave }: { config: any; onSave: (val: string) => void }) {
  const [val, setVal] = useState(JSON.stringify(config.value));
  return (
    <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
      <div>
        <div className="font-mono font-semibold text-slate-900">{config.configKey}</div>
        <div className="text-slate-500 mt-0.5">{config.description}</div>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={val}
          onChange={(e) => setVal(e.target.value)}
          className="rounded border border-slate-300 px-2.5 py-1.5 font-mono w-64"
        />
        <button
          type="button"
          onClick={() => onSave(val)}
          className="px-3 py-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          保存
        </button>
      </div>
    </div>
  );
}
