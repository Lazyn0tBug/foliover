/**
 * 项目材料：资料的提供、更新、清理与下载（DOC-02 §3.5、§8.2 提供资料）。
 * 本应用只托管资料，评审在线下进行，不引用资料；项目始终以最新基线为准。
 * - 看：业务管理员、领导，以及本项目的项目人员；
 * - 交与清理：业务管理员都可以；项目人员只能为本项目交、清理默认提交方为项目人员的材料；
 * - 文件的大小上限与允许的扩展名取系统参数 material.maxSizeMb、material.allowedExts。
 */
import crypto from 'node:crypto';
import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf, can } from '../../domain/src/common/permissions.ts';
import type { MaterialKind } from '../../domain/src/materials/material-kinds.ts';
import {
  groupMaterialCopies,
  nextVersionNo,
  normalizeMaterialSubmission,
  type Material,
  type MaterialForm,
} from '../../domain/src/materials/materials.ts';
import type { RepositoryBundle } from '../../domain/src/ports/repository-context.ts';
import type { ReqBody, UseCaseContext } from './context.ts';
import type { UploadedFile } from './uploads.ts';
import { emitWorkflowFact } from './workflow-fact.ts';

export const DEFAULT_MATERIAL_MAX_MB = 50;
export const DEFAULT_MATERIAL_EXTS = [
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.wps',
  '.et',
  '.dps',
  '.ofd',
  '.txt',
  '.md',
  '.csv',
  '.png',
  '.jpg',
  '.jpeg',
  '.zip',
  '.7z',
  '.rar',
];

/** 资料文件的大小上限（MB）与允许的扩展名：取系统参数，无效时用默认值。 */
export async function materialFileLimits(repos: Pick<RepositoryBundle, 'systemConfig'>) {
  const [mb, exts] = await Promise.all([
    repos.systemConfig.getConfigValue<unknown>('material.maxSizeMb', DEFAULT_MATERIAL_MAX_MB),
    repos.systemConfig.getConfigValue<unknown>('material.allowedExts', DEFAULT_MATERIAL_EXTS),
  ]);
  const maxSizeMb =
    typeof mb === 'number' && Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_MATERIAL_MAX_MB;
  const allowedExts =
    Array.isArray(exts) && exts.every((e) => typeof e === 'string') && exts.length > 0
      ? exts.map((e) => (e.startsWith('.') ? e : `.${e}`).toLowerCase())
      : DEFAULT_MATERIAL_EXTS;
  return { maxSizeMb, allowedExts };
}

interface Access {
  project: { id: string; projectCode: string; name: string };
  canView: boolean;
  isAdmin: boolean;
  isMember: boolean;
}

async function accessOf(ctx: UseCaseContext, projectId: string): Promise<Access> {
  const { repos, actor } = ctx;
  const project = await repos.projects.findProjectById(projectId);
  if (!project) throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  const isAdmin = can(actor, 'TASK_MANAGE');
  const isMember = Boolean(await repos.projects.getProjectMemberRole(projectId, actor.id));
  const canView = isAdmin || actor.isLeader || isMember;
  if (!canView) throw new DomainError('NOT_FOUND', '项目不存在或无访问权限');
  return {
    project: { id: project.id, projectCode: project.projectCode, name: project.name },
    canView,
    isAdmin,
    isMember,
  };
}

function canSubmitKind(access: Access, kind: Pick<MaterialKind, 'defaultSubmitter'>): boolean {
  return access.isAdmin || (access.isMember && kind.defaultSubmitter === 'PROJECT_MEMBER');
}

function assertCanSubmit(access: Access, kind: MaterialKind, what: string): void {
  if (canSubmitKind(access, kind)) return;
  throw new DomainError(
    'FORBIDDEN_ROLE',
    access.isMember
      ? `「${kind.name}」由业务管理员提供，项目人员不能${what}`
      : `只有业务管理员与本项目的项目人员可以${what}`,
  );
}

function materialView(m: Material, names: Map<string, string>) {
  return {
    id: m.id,
    seriesId: m.seriesId,
    versionNo: m.versionNo,
    title: m.title,
    form: m.form,
    url: m.url,
    fileName: m.fileName,
    fileSize: m.fileSize,
    mimeType: m.mimeType,
    note: m.note,
    uploadedBy: m.uploadedBy,
    uploadedByName: names.get(m.uploadedBy) ?? null,
    uploadedAt: m.uploadedAt,
  };
}

/**
 * 项目材料：按材料分组，每份资料列出最新版本与历次版本；另给可以提交的材料与文件限制。
 * 没有资料的材料不列在分组里，但列在可提交的材料里。
 */
export async function listProjectMaterials(ctx: UseCaseContext, input: { projectId: string }) {
  const { repos } = ctx;
  const projectId = String(input.projectId);
  const access = await accessOf(ctx, projectId);
  const [materials, kinds, limits] = await Promise.all([
    repos.materials.listProjectMaterials(projectId),
    repos.materialKinds.listMaterialKinds(),
    materialFileLimits(repos),
  ]);
  const userIds = [...new Set(materials.map((m) => m.uploadedBy))];
  const users = userIds.length ? await repos.users.findUsersByIds(userIds) : [];
  const names = new Map(users.map((u) => [u.id, u.displayName]));
  const copies = groupMaterialCopies(materials);
  const kindByCode = new Map(kinds.map((k) => [k.code, k]));
  const groups = kinds
    .map((k) => ({
      kindCode: k.code,
      kindName: k.name,
      tags: k.tags,
      canSubmit: canSubmitKind(access, k),
      copies: copies
        .filter((c) => c.materialKindCode === k.code)
        .map((c) => ({
          seriesId: c.seriesId,
          latest: materialView(c.latest, names),
          versions: c.versions.map((v) => materialView(v, names)),
        })),
    }))
    .filter((g) => g.copies.length > 0);
  return {
    projectId,
    project: access.project,
    canManage: access.isAdmin || access.isMember,
    groups,
    /** 可以提交的材料（启用的），按名录次序 */
    submittableKinds: kinds
      .filter((k) => k.isActive && canSubmitKind(access, k))
      .map((k) => ({ code: k.code, name: k.name, tags: k.tags })),
    limits,
    unknownKinds: copies.filter((c) => !kindByCode.has(c.materialKindCode)).length,
  };
}

/**
 * 提供资料：新增一份（开新系列），或更新某一份（seriesId 给出时，同一项目同一材料，版本号加一）。
 * 文件先存入存储目录再写记录；写记录失败时，没有别的资料用这个文件就删去它。
 */
export async function provideMaterial(
  ctx: UseCaseContext,
  input: {
    projectId: string;
    fields: {
      materialKindCode?: string;
      form: MaterialForm;
      title?: string;
      url?: string;
      note?: string;
      seriesId?: string;
    };
    file: UploadedFile | null;
  },
) {
  const { repos, actor, services } = ctx;
  const projectId = String(input.projectId);
  const access = await accessOf(ctx, projectId);
  const f = input.fields;
  const form: MaterialForm = f.form === 'LINK' ? 'LINK' : 'FILE';

  let series: Material[] = [];
  let kindCode = f.materialKindCode ?? '';
  if (f.seriesId) {
    series = await repos.materials.listSeries(f.seriesId);
    const base = series[0];
    if (!base || base.projectId !== projectId) {
      throw new DomainError('NOT_FOUND', '要更新的资料不存在');
    }
    kindCode = base.materialKindCode;
  }
  if (!kindCode) throw new DomainError('VALIDATION_ERROR', '请选择材料');
  const kind = await repos.materialKinds.findMaterialKind(kindCode);
  if (!kind) throw new DomainError('VALIDATION_ERROR', `材料名录里没有「${kindCode}」`);
  if (!kind.isActive && !f.seriesId) {
    throw new DomainError('VALIDATION_ERROR', `「${kind.name}」已停用，不能再新增`);
  }
  assertCanSubmit(access, kind, f.seriesId ? '更新这份资料' : '提交这种材料');

  const submission = normalizeMaterialSubmission({
    title: f.title ?? (f.seriesId ? series[0]!.title : undefined),
    form,
    url: f.url,
    note: f.note,
    fileName: input.file?.name ?? null,
  });
  if (form === 'FILE' && !input.file) {
    throw new DomainError('VALIDATION_ERROR', '请选择要上传的文件');
  }

  const stored =
    form === 'FILE' && input.file
      ? services.saveMaterialFile({
          name: input.file.name,
          content: input.file.content,
          ...(await materialFileLimits(repos)),
        })
      : null;

  const id = crypto.randomUUID();
  const material: Material = {
    id,
    projectId,
    materialKindCode: kind.code,
    seriesId: f.seriesId ? series[0]!.seriesId : id,
    versionNo: f.seriesId ? nextVersionNo(series) : 1,
    title: submission.title,
    form,
    url: submission.url,
    fileName: stored?.fileName ?? null,
    fileSize: stored?.fileSize ?? null,
    mimeType: stored?.mimeType ?? null,
    checksum: stored?.checksum ?? null,
    storagePath: stored?.storagePath ?? null,
    note: submission.note,
    uploadedBy: actor.id,
    uploadedAt: new Date().toISOString(),
  };
  try {
    await repos.runInTx(async (tx) => {
      await tx.materials.createMaterial(material);
      await emitWorkflowFact(tx, ctx, {
        ontologyAction: 'provideMaterial',
        objectType: 'Material',
        objectId: id,
        action: 'MATERIAL_PROVIDED',
        targetType: 'MATERIAL',
        coordinates: { projectId },
        publicFact: {
          projectId,
          materialKindCode: kind.code,
          seriesId: material.seriesId,
          versionNo: material.versionNo,
          title: material.title,
          form,
          fileName: material.fileName,
          fileSize: material.fileSize,
          checksum: material.checksum,
        },
      });
    });
  } catch (err) {
    if (stored && (await repos.materials.countByStoragePath(stored.storagePath)) === 0) {
      services.removeMaterialFile(stored.storagePath);
    }
    throw err;
  }
  return listProjectMaterials(ctx, { projectId });
}

/**
 * 清理资料：清理一个版本，或整份资料（全部版本）。清理即删除记录，同一文件不再被引用时一并删去；
 * 清理了最新版本的，上一个版本成为这一份的最新版本。
 */
export async function removeMaterial(
  ctx: UseCaseContext,
  input: { projectId: string; materialId: string; body: ReqBody<'removeMaterial'> },
) {
  const { repos, actor, services } = ctx;
  const projectId = String(input.projectId);
  const access = await accessOf(ctx, projectId);
  const target = await repos.materials.findMaterial(String(input.materialId));
  if (!target || target.projectId !== projectId) {
    throw new DomainError('NOT_FOUND', '资料不存在');
  }
  const kind = await repos.materialKinds.findMaterialKind(target.materialKindCode);
  if (!kind) throw new DomainError('NOT_FOUND', '资料所属的材料不存在');
  assertCanSubmit(access, kind, '清理这份资料');
  const whole = input.body.scope === 'COPY';
  const removed = whole ? await repos.materials.listSeries(target.seriesId) : [target];
  const paths = [...new Set(removed.map((m) => m.storagePath).filter((p): p is string => !!p))];

  await repos.runInTx(async (tx) => {
    await tx.materials.deleteMaterials(removed.map((m) => m.id));
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MATERIAL_REMOVED',
      targetType: 'MATERIAL',
      targetId: target.id,
      diffSnapshot: {
        projectId,
        materialKindCode: target.materialKindCode,
        seriesId: target.seriesId,
        title: target.title,
        scope: whole ? 'COPY' : 'VERSION',
        removed: removed.map((m) => ({
          id: m.id,
          versionNo: m.versionNo,
          fileName: m.fileName,
          url: m.url,
          checksum: m.checksum,
        })),
      },
      clientIp: ctx.clientIp,
    });
  });
  for (const p of paths) {
    if ((await repos.materials.countByStoragePath(p)) === 0) services.removeMaterialFile(p);
  }
  return listProjectMaterials(ctx, { projectId });
}

/** 下载资料文件：能看项目材料的人都可以下载；链接资料没有文件。 */
export async function downloadMaterial(
  ctx: UseCaseContext,
  input: { projectId: string; materialId: string },
): Promise<{ fileName: string; mimeType: string; content: Uint8Array }> {
  const projectId = String(input.projectId);
  await accessOf(ctx, projectId);
  const m = await ctx.repos.materials.findMaterial(String(input.materialId));
  if (!m || m.projectId !== projectId) throw new DomainError('NOT_FOUND', '资料不存在');
  if (m.form !== 'FILE' || !m.storagePath) {
    throw new DomainError('VALIDATION_ERROR', '这份资料是链接，没有文件可下载');
  }
  return {
    fileName: m.fileName ?? 'material',
    mimeType: m.mimeType ?? 'application/octet-stream',
    content: ctx.services.readMaterialFile(m.storagePath),
  };
}
