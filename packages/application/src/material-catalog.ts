import { DomainError } from '../../domain/src/common/errors.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';
import {
  normalizeMaterialKind,
  type MaterialKind,
  type MaterialKindFields,
} from '../../domain/src/materials/material-kinds.ts';
import {
  normalizeMaterialSet,
  type MaterialSet,
  type MaterialSetFields,
} from '../../domain/src/materials/material-sets.ts';
import type { ReqBody, UseCaseContext } from './context.ts';

/**
 * 材料名录与材料集的维护（DOC-02 §8.1 editMaterialKinds、editMaterialSet）。名录是共享目录，
 * 引用、不复制；材料集是模板，任务模板选它为默认，创建项目集时复制给任务。都只停用、不删除。
 */
export async function listMaterialKinds(ctx: UseCaseContext) {
  return { materialKinds: await ctx.repos.materialKinds.listMaterialKinds() };
}

function kindFieldsOf(k: MaterialKind): MaterialKindFields {
  const { code: _code, createdAt: _c, updatedAt: _u, ...fields } = k;
  return fields;
}

export async function createMaterialKind(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createMaterialKind'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const all = await repos.materialKinds.listMaterialKinds();
  const { code, ...fields } = normalizeMaterialKind(input.body, all);

  await repos.runInTx(async (tx) => {
    await tx.materialKinds.createMaterialKind({ code, actorId: actor.id, ...fields });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MATERIAL_KIND_CREATED',
      targetType: 'MATERIAL_KIND',
      targetId: code,
      diffSnapshot: { code, ...fields },
      clientIp,
    });
  });

  return (await repos.materialKinds.findMaterialKind(code))!;
}

/** 修改名录里的材料：只覆盖提交了的项；编码不可改。停用后不能再加入材料集，已在集里的照旧。 */
export async function updateMaterialKind(
  ctx: UseCaseContext,
  input: { materialKindCode: string; body: ReqBody<'updateMaterialKind'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const code = String(input.materialKindCode).toUpperCase();
  const all = await repos.materialKinds.listMaterialKinds();
  const existing = all.find((k) => k.code === code);
  if (!existing) throw new DomainError('NOT_FOUND', '名录里没有这种材料');
  const { code: _same, ...after } = normalizeMaterialKind(input.body, all, existing);
  const before = kindFieldsOf(existing);

  await repos.runInTx(async (tx) => {
    await tx.materialKinds.updateMaterialKind(code, after, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MATERIAL_KIND_UPDATED',
      targetType: 'MATERIAL_KIND',
      targetId: code,
      diffSnapshot: { before, after },
      clientIp,
    });
  });

  return (await repos.materialKinds.findMaterialKind(code))!;
}

export async function listMaterialSets(ctx: UseCaseContext) {
  return { materialSets: await ctx.repos.materialSets.listMaterialSets() };
}

function setFieldsOf(s: MaterialSet): MaterialSetFields {
  const { code: _code, createdAt: _c, updatedAt: _u, ...fields } = s;
  return fields;
}

export async function createMaterialSet(
  ctx: UseCaseContext,
  input: { body: ReqBody<'createMaterialSet'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const all = await repos.materialSets.listMaterialSets();
  const kinds = await repos.materialKinds.listMaterialKinds();
  const { code, ...fields } = normalizeMaterialSet(input.body, all, kinds);

  await repos.runInTx(async (tx) => {
    await tx.materialSets.createMaterialSet({ code, actorId: actor.id, ...fields });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MATERIAL_SET_CREATED',
      targetType: 'MATERIAL_SET',
      targetId: code,
      diffSnapshot: { code, ...fields },
      clientIp,
    });
  });

  return (await repos.materialSets.findMaterialSet(code))!;
}

/** 修改材料集：只覆盖提交了的项，条目整份保存；只影响之后新建的项目集。 */
export async function updateMaterialSet(
  ctx: UseCaseContext,
  input: { materialSetCode: string; body: ReqBody<'updateMaterialSet'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const code = String(input.materialSetCode).toUpperCase();
  const all = await repos.materialSets.listMaterialSets();
  const existing = all.find((s) => s.code === code);
  if (!existing) throw new DomainError('NOT_FOUND', '材料集不存在');
  const kinds = await repos.materialKinds.listMaterialKinds();
  const { code: _same, ...after } = normalizeMaterialSet(input.body, all, kinds, existing);
  const before = setFieldsOf(existing);

  await repos.runInTx(async (tx) => {
    await tx.materialSets.updateMaterialSet(code, after, actor.id);
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'MATERIAL_SET_UPDATED',
      targetType: 'MATERIAL_SET',
      targetId: code,
      diffSnapshot: { before, after },
      clientIp,
    });
  });

  return (await repos.materialSets.findMaterialSet(code))!;
}
