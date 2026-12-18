import { useEffect, useRef, useState } from 'react';
import { Sparkles, Upload } from 'lucide-react';
import { markJobSeen, waitForJob, type StartedJob } from '../../../api/jobs.ts';
import type { RubricImportResult } from '../../../api/reviews.ts';
import { errorMessage } from '../../../lib/errors.ts';
import { Modal } from '../../../components/Modal.tsx';
import { Notice } from '../../../components/Notice.tsx';

/**
 * 上传 Excel 评审表，由 AI 编译为一个新的评分模型（评审里与评分模型页共用）。
 * 上传后服务端以长任务执行解析与写入，这里轮询结果；网络短暂中断会自动重试，
 * 即使离开页面，导入也会在服务端完成，重新打开时由 useResumedExcelImport 接回结果。
 *
 * start 发起导入（评审里还会复制为评审的临时基线，评分模型页只新建评分模型）；
 * description 与 submitLabel 说明这次导入会带来什么。
 */
export function ExcelImportModal({
  start,
  description,
  submitLabel,
  onClose,
  onCompiled,
}: {
  start: (form: FormData) => Promise<StartedJob>;
  description: string;
  submitLabel: string;
  onClose: () => void;
  onCompiled: (result: RubricImportResult) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [stageText, setStageText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // 关闭弹窗或离开页面时停止轮询（导入本身在服务端继续执行完）
  useEffect(() => () => abortRef.current?.abort(), []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('请选择 .xlsx 评审表文件');
      return;
    }
    setCompiling(true);
    setError(null);
    setStageText(null);
    const controller = new AbortController();
    abortRef.current = controller;
    let jobId: string | null = null;
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (name.trim()) fd.append('name', name.trim());
      const { job } = await start(fd);
      jobId = job.id;
      const res = await waitForJob<RubricImportResult>(job, {
        signal: controller.signal,
        onProgress: (p) => setStageText(p.detail || p.stage),
        onConnectionChange: (lost) => {
          if (lost) setStageText('连接中断，正在重试...');
        },
      });
      // 结果已在这里展示，重新打开评审时不再补提示
      markJobSeen(job.id);
      onCompiled(res);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (jobId) markJobSeen(jobId);
      // 任务失败的消息带上追踪号（errorMessage 对 httpStatus 0 的错误会补上）
      setError(errorMessage(err, 'Excel AI 编译失败'));
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setCompiling(false);
      setStageText(null);
    }
  };

  return (
    <Modal
      title="从 Excel 评分表导入评分模型"
      icon={<Sparkles className="w-4 h-4 text-blue-600" />}
      size="lg"
      onClose={onClose}
      closeDisabled={compiling}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <Notice>{error}</Notice>}
        {compiling && stageText && (
          <div className="text-slate-600" role="status">
            {stageText}
          </div>
        )}

        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 leading-relaxed">
          系统读取工作表、合并单元格与批注，识别打分、通过、客观项与意见项，生成一个新的评分模型。
          {description}客观项由 AI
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
            {compiling ? '正在解析...' : submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
