import { useState } from 'react';
import { Modal } from '../../components/Modal.tsx';
import { FeedbackNotice, type Feedback } from '../../components/Notice.tsx';
import { errorMessage } from '../../lib/errors.ts';
import { provideMaterial, type MaterialCopy, type ProjectMaterials } from '../../api/materials.ts';

type Form = 'FILE' | 'LINK';

/**
 * 提交资料：新增一份（选材料），或更新某一份（copy 给出时，材料与名称沿用这一份）。
 * 文件受系统参数限制（大小与扩展名）；更大的文件请以链接提交。
 */
export function MaterialUploadModal({
  projectId,
  data,
  copy,
  onClose,
  onSaved,
}: {
  projectId: string;
  data: ProjectMaterials;
  /** 给出时为更新这一份 */
  copy?: MaterialCopy & { kindName: string };
  onClose: () => void;
  onSaved: (next: ProjectMaterials) => void;
}) {
  const [kindCode, setKindCode] = useState(data.submittableKinds[0]?.code ?? '');
  const [form, setForm] = useState<Form>(copy?.latest.form ?? 'FILE');
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState(copy?.latest.title ?? '');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const { maxSizeMb, allowedExts } = data.limits;
  const tooBig = file ? file.size > maxSizeMb * 1024 * 1024 : false;

  const submit = async () => {
    const body = new FormData();
    if (copy) body.set('seriesId', copy.seriesId);
    else body.set('materialKindCode', kindCode);
    body.set('form', form);
    if (title.trim()) body.set('title', title.trim());
    if (note.trim()) body.set('note', note.trim());
    if (form === 'LINK') body.set('url', url.trim());
    else if (file) body.set('file', file);
    setBusy(true);
    setFeedback(null);
    try {
      onSaved(await provideMaterial(projectId, body));
    } catch (err) {
      setFeedback({ type: 'err', text: errorMessage(err, '提交失败') });
    } finally {
      setBusy(false);
    }
  };

  const ready =
    (copy || kindCode) && (form === 'LINK' ? url.trim() !== '' : file !== null && !tooBig);

  return (
    <Modal
      title={copy ? `更新「${copy.latest.title}」` : '提交资料'}
      onClose={onClose}
      closeDisabled={busy}
      size="lg"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-3 py-1.5 rounded-md border border-slate-300 text-xs text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || !ready}
            className="px-3 py-1.5 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? '提交中…' : copy ? `提交第 ${copy.latest.versionNo + 1} 版` : '提交'}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-xs">
        {copy ? (
          <p className="text-slate-600">
            {copy.kindName} · 现为第 {copy.latest.versionNo}{' '}
            版。新版本成为这一份的最新版本，旧版本保留。
          </p>
        ) : (
          <label className="block space-y-1">
            <span className="text-slate-600">材料</span>
            <select
              value={kindCode}
              onChange={(e) => setKindCode(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5"
            >
              {data.submittableKinds.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.name}
                  {k.tags.length ? `（${k.tags.join('、')}）` : ''}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex gap-4">
          {(['FILE', 'LINK'] as const).map((f) => (
            <label key={f} className="inline-flex items-center gap-1.5">
              <input type="radio" checked={form === f} onChange={() => setForm(f)} />
              {f === 'FILE' ? '上传文件' : '填写链接'}
            </label>
          ))}
        </div>
        {form === 'FILE' ? (
          <label className="block space-y-1">
            <input
              type="file"
              accept={allowedExts.join(',')}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs"
            />
            <span className={tooBig ? 'text-red-600' : 'text-slate-400'}>
              单个文件不超过 {maxSizeMb} MB；被测版本等大文件请填写链接。
            </span>
          </label>
        ) : (
          <label className="block space-y-1">
            <span className="text-slate-600">链接</span>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://"
              className="w-full rounded-md border border-slate-300 px-2 py-1.5"
            />
          </label>
        )}
        <label className="block space-y-1">
          <span className="text-slate-600">名称（不填取文件名；分册时写明，例如上册）</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-slate-600">说明（选填）</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            rows={2}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5"
          />
        </label>
        <FeedbackNotice feedback={feedback} />
      </div>
    </Modal>
  );
}
