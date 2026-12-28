import { validateOrderedStages } from '../../domain/src/research/actions.ts';
import type { UseCaseContext, ReqBody, QueryInput } from './context.ts';
import { actorRoleOf } from '../../domain/src/common/permissions.ts';

export async function listStages(
  ctx: UseCaseContext,
  input: { query: QueryInput<'includeInactive'> },
) {
  const { repos } = ctx;
  const q = input.query;
  const includeInactive = q.includeInactive === true;
  const [stages, usedCodes] = await Promise.all([
    repos.stages.listStageDefinitions(includeInactive),
    repos.stages.listUsedStageCodes(),
  ]);
  const usedSet = new Set(usedCodes);
  const revision = stages.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 1);

  return {
    revision,
    stages: stages.map((s) => ({
      ...s,
      isUsed: usedSet.has(s.stageCode),
    })),
  };
}

export async function replaceStages(
  ctx: UseCaseContext,
  input: { body: ReqBody<'replaceStages'> },
) {
  const { repos, actor, traceId, clientIp } = ctx;
  const body = input.body;
  const rawStages = Array.isArray(body.stages) ? body.stages : [];

  const [existingStages, usedCodes] = await Promise.all([
    repos.stages.listStageDefinitions(true),
    repos.stages.listUsedStageCodes(),
  ]);
  const validated = validateOrderedStages(rawStages, new Set(usedCodes));
  const currentRev = existingStages.reduce((acc, s) => Math.max(acc, s.revision ?? 1), 0);
  const nextRevision = currentRev + 1;

  await repos.runInTx(async (tx) => {
    await tx.stages.replaceStageDefinitions({
      stages: validated,
      nextRevision,
      actorId: actor.id,
    });
    await tx.audit.recordAuditLog({
      traceId,
      actorId: actor.id,
      actorRole: actorRoleOf(actor),
      action: 'STAGES_UPDATED',
      targetType: 'STAGE_DEFINITION',
      targetId: 'GLOBAL_STAGES',
      diffSnapshot: { revision: nextRevision, count: validated.length },
      clientIp: clientIp,
    });
  });

  const updated = await repos.stages.listStageDefinitions(true);
  return { revision: nextRevision, stages: updated };
}
