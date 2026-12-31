/**
 * 项目全景语义读模型（DOC-10 §6.1）：
 * 一次返回项目基本信息、当前环节与推出依据、5 个环节下的评审/检查/资料概览，
 * 以及独立能力资产库的只读关联摘要。
 */
import { isScoreBlind } from '../../../domain/src/common/permissions.ts';
import { explainProjectStage, STAGES } from '../../../domain/src/research/stages.ts';
import type { UseCaseContext } from '../context.ts';
import { loadProjectRecords } from '../projects.ts';
import { confirmedExecutionIds } from '../review-confirmations.ts';
import {
  assertCanViewProject,
  itemStatusForRole,
  seesUnconfirmedResults,
} from '../review-shared.ts';

export async function getProjectOverview(ctx: UseCaseContext, input: { projectId: string }) {
  const { repos, actor } = ctx;
  const project = await assertCanViewProject(repos, actor, String(input.projectId));

  const [recordOf, activities, materials, checkRecords, capabilities, achievements] =
    await Promise.all([
      loadProjectRecords(repos, [project.id]),
      repos.activities.listActivitiesByProject(project.id),
      repos.materials.listProjectMaterials(project.id),
      repos.checks.listRecordsByProject(project.id),
      repos.capabilities.listCapabilities({ sourceProjectId: project.id }),
      repos.capabilities.listAchievements({ sourceProjectId: project.id }),
    ]);

  const stageExplanation = explainProjectStage(recordOf(project.id));
  const activityIds = activities.map((a) => a.id);
  const [execSummaries, sessionItems] = await Promise.all([
    activityIds.length > 0 ? repos.executions.listExecutionSummariesByActivityIds(activityIds) : [],
    activityIds.length > 0 ? repos.reviewSessions.listItemsByActivities(activityIds) : [],
  ]);

  const sessionIds = [
    ...new Set(sessionItems.filter((i) => i.executionId && !i.cancelledAt).map((i) => i.sessionId)),
  ];
  const sessions =
    sessionIds.length > 0 ? await repos.reviewSessions.listSessionsByIds(sessionIds) : [];
  const sessionById = new Map(sessions.map((s) => [s.id, s]));
  const sessionByExecId = new Map(
    sessionItems
      .filter((i) => i.executionId && !i.cancelledAt)
      .map((i) => [i.executionId!, sessionById.get(i.sessionId) ?? null] as const),
  );

  const execByActivity = new Map<string, typeof execSummaries>();
  for (const e of execSummaries) {
    const list = execByActivity.get(e.activityId) ?? [];
    list.push(e);
    execByActivity.set(e.activityId, list);
  }

  const blind = isScoreBlind(actor);
  const canSeeUnconfirmed = seesUnconfirmedResults(actor);

  const stages = STAGES.map((stage) => {
    const stageReviews = activities
      .filter((a) => a.stageCode === stage.stageCode)
      .map((a) => {
        const execs = execByActivity.get(a.id) ?? [];
        const confirmed = confirmedExecutionIds(execs);
        const current = execs.find((e) => e.id === a.currentExecutionId);
        const awaitingConfirmation = Boolean(
          current &&
          current.lifecycleStatus === 'COMPLETED' &&
          !current.isRevoked &&
          !confirmed.has(current.id),
        );
        const session = current ? (sessionByExecId.get(current.id) ?? null) : null;
        return {
          id: a.id,
          reviewId: a.reviewId ?? null,
          title: a.title,
          status: itemStatusForRole(a.status, awaitingConfirmation, actor),
          awaitingConfirmation: canSeeUnconfirmed ? awaitingConfirmation : false,
          finalScore:
            blind || !current || (!canSeeUnconfirmed && awaitingConfirmation)
              ? null
              : current.finalScore,
          session: session ? { id: session.id, seq: session.seq, title: session.title } : null,
        };
      });

    return {
      stageCode: stage.stageCode,
      name: stage.name,
      sortOrder: stage.sortOrder,
      reviews: stageReviews,
    };
  });

  return {
    project,
    stageExplanation,
    stages,
    materialsCount: materials.length,
    checkRecordsCount: checkRecords.length,
    linkedCapabilities: capabilities.map((c) => ({
      id: c.id,
      name: c.name,
      version: c.version,
      capabilityType: c.capabilityType,
    })),
    linkedAchievements: achievements.map((a) => ({
      id: a.id,
      title: a.title,
      achievementType: a.achievementType,
      status: a.status,
    })),
  };
}
