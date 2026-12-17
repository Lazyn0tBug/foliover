import { useState } from 'react';
import { Sparkles, Upload, X } from 'lucide-react';
import { apiUpload } from '../../lib/api.ts';
import { errorMessage } from '../../lib/errors.ts';

/** 上传 Excel 评审表，由 AI 编译为评分模型草稿（只在评审页里使用）。 */
export function CompileExcelModal({
  uploadUrl,
  onClose,
  onCompiled,
}: {
  uploadUrl: string;
  onClose: () => void;
  onCompiled: (result: { rubric: any; formulaErrors?: unknown[] }) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('请选择 .xlsx 评审表文件');
      return;
    }
    setCompiling(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (name.trim()) fd.append('name', name.trim());
      const res = await apiUpload<{
        rubric: any;
        aiInferences: string[];
        warnings: string[];
        degraded: boolean;
        formulaErrors?: unknown[];
      }>(uploadUrl, fd);
      onCompiled(res);
    } catch (err) {
      setError(errorMessage(err, 'Excel AI 编译失败'));
    } finally {
      setCompiling(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">从 Excel 评分表导入评分模型</h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {error && (
            <div className="p-3 rounded border border-red-200 bg-red-50 text-red-700">{error}</div>
          )}

          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 leading-relaxed">
            系统读取工作表、合并单元格与批注，识别打分、通过、客观项与意见项，生成一个新的评分模型（第
            1 版，编辑中，归本评审）。客观项由 AI
            选公式模型并写出公式，请逐项检查后确认。未配置大模型时使用本地规则解析。
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1.5">
              选择 Excel 评审表 (.xlsx) *
            </label>
            <label className="flex items-center justify-center gap-2 w-full rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 cursor-pointer hover:bg-slate-100/70">
              <Upload className="w-4 h-4 text-slate-500" />
              <span className="text-slate-700 font-medium">
                {file
                  ? `${file.name} (${(file.size / 1024).toFixed(1)} KB)`
                  : '点击选择本地 .xlsx 文件'}
              </span>
              <input
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFile(f);
                  if (f && !name) {
                    setName(f.name.replace(/\.xlsx$/i, ''));
                  }
                }}
              />
            </label>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">评分模型名称（选填）</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="默认取 Excel 文件名"
              className="w-full rounded-md border border-slate-300 px-3 py-1.5"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-md border border-slate-200 text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={compiling || !file}
              className="px-4 py-2 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60"
            >
              {compiling ? '正在解析...' : '导入并替换评审的评分模型'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
