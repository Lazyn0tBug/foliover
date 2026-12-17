import { useState, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { apiDownload } from '../lib/api.ts';
import { errorMessage } from '../lib/errors.ts';

/**
 * 下载按钮：经 apiDownload 下载，下载中禁用，出错时在按钮旁显示原因（附追踪号）。
 * path 是 /api/v1 之后的路径，fallbackName 是响应里没有文件名时用的名字。
 */
export function DownloadButton({
  path,
  fallbackName,
  className,
  children,
}: {
  path: string;
  fallbackName: string;
  className?: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onClick = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiDownload(path, fallbackName);
    } catch (err) {
      setError(errorMessage(err, '下载失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={busy}
        className={`${className ?? ''} disabled:opacity-60 disabled:cursor-wait`}
      >
        <Download className="w-3.5 h-3.5" /> {busy ? '下载中…' : children}
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}
