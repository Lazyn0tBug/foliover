import { DomainError } from '../common/errors.ts';

/**
 * 资料：外部以文件或链接提供的一份资料的一个版本，归属项目，按材料归类。
 * 本应用只托管资料：评审在线下进行，不引用资料，专家与项目始终以最新基线为准。
 * 同一份资料的各版本同属一个系列，版本号在系列内递增；新增一份即开一个新系列，分册与新旧版本可以并存。
 */
export type MaterialForm = 'FILE' | 'LINK';

export interface Material {
  id: string;
  projectId: string;
  materialKindCode: string;
  /** 同一份资料的各版本共用；首版即自己的编号 */
  seriesId: string;
  versionNo: number;
  /** 这一份的名称，例如上册、附件一 */
  title: string;
  form: MaterialForm;
  url: string | null;
  fileName: string | null;
  fileSize: number | null;
  mimeType: string | null;
  /** SHA-256 */
  checksum: string | null;
  /** 存储目录下的相对位置 */
  storagePath: string | null;
  note: string | null;
  uploadedBy: string;
  uploadedAt: string;
}

/** 提交资料时由提交人给出的内容（文件信息由存储写入后补上）。 */
export interface MaterialSubmission {
  title: string;
  form: MaterialForm;
  url: string | null;
  note: string | null;
}

const TITLE_MAX = 100;
const NOTE_MAX = 500;
const URL_MAX = 2000;

function invalid(message: string): never {
  throw new DomainError('VALIDATION_ERROR', message);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 校验并整理提交的资料：链接须为 http 或 https；名称缺省时取文件名（去掉扩展名）或链接；
 * 名称不超过 100 字，说明不超过 500 字。
 */
export function normalizeMaterialSubmission(input: {
  title?: unknown;
  form: MaterialForm;
  url?: unknown;
  note?: unknown;
  fileName?: string | null;
}): MaterialSubmission {
  const url = input.form === 'LINK' ? text(input.url) : '';
  if (input.form === 'LINK') {
    if (!url) invalid('请填写链接');
    if (url.length > URL_MAX) invalid(`链接不能超过 ${URL_MAX} 字`);
    if (!/^https?:\/\/\S+$/i.test(url)) invalid('链接须以 http:// 或 https:// 开头');
  } else if (!input.fileName) {
    invalid('请选择要上传的文件');
  }
  const fallback = input.form === 'FILE' ? (input.fileName ?? '').replace(/\.[^.]+$/, '') : url;
  const title = (text(input.title) || fallback).slice(0, TITLE_MAX).trim();
  if (!title) invalid('请填写资料名称');
  if (text(input.title).length > TITLE_MAX) invalid(`资料名称不能超过 ${TITLE_MAX} 字`);
  const note = text(input.note);
  if (note.length > NOTE_MAX) invalid(`说明不能超过 ${NOTE_MAX} 字`);
  return { title, form: input.form, url: url || null, note: note || null };
}

/** 一份资料（一个系列）：各版本按版本号从新到旧，第一个即最新版本。 */
export interface MaterialCopy {
  seriesId: string;
  materialKindCode: string;
  latest: Material;
  versions: Material[];
}

/**
 * 按系列归并：每个系列一份，版本从新到旧；各份按最新版本的提交时间从新到旧。
 * 各份的最新版本即项目的最新基线。
 */
export function groupMaterialCopies(materials: readonly Material[]): MaterialCopy[] {
  const bySeries = new Map<string, Material[]>();
  for (const m of materials) {
    const list = bySeries.get(m.seriesId);
    if (list) list.push(m);
    else bySeries.set(m.seriesId, [m]);
  }
  const copies: MaterialCopy[] = [];
  for (const [seriesId, list] of bySeries) {
    const versions = [...list].sort((a, b) => b.versionNo - a.versionNo);
    copies.push({
      seriesId,
      materialKindCode: versions[0]!.materialKindCode,
      latest: versions[0]!,
      versions,
    });
  }
  return copies.sort(
    (a, b) =>
      b.latest.uploadedAt.localeCompare(a.latest.uploadedAt) ||
      b.latest.id.localeCompare(a.latest.id),
  );
}

/** 项目的最新基线：每份资料的最新版本。 */
export function latestBaseline(materials: readonly Material[]): Material[] {
  return groupMaterialCopies(materials).map((c) => c.latest);
}

/** 更新某一份：新版本接在系列里最大的版本号之后。 */
export function nextVersionNo(series: readonly Pick<Material, 'versionNo'>[]): number {
  return series.reduce((max, m) => Math.max(max, m.versionNo), 0) + 1;
}
