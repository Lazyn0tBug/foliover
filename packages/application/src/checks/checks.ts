/**
 * 检查类任务用例（DOC-02 §8.4、DOC-03 §3.9）：列表、详情、开启检查轮次与记录检查结果。
 * 确认与通报附件用例见 confirmations.ts。
 */
import crypto from 'node:crypto';
import {
  acceptanceTestProjectResult,
  assertMonthlyRoundMonth,
  isInMonthlyCheckScope,
  normalizeCheckResults,
  normalizeOutcomeEntries,
} from '../../../domain/src/check/rules.ts';
import type { CheckRecord, OutcomeEntry } from '../../../domain/src/check/types.ts';
import { DomainError } from '../../../domain/src/common/errors.ts';
import { actorRoleOf, can } from '../../../domain/src/common/permissions.ts';
import {
  normalizeConfirmationNote,
  validConfirmation,
  type Confirmation,
} from '../../../domain/src/tasks/confirmations.ts';
import type { UseCaseContext } from '../context.ts';
import { loadProjectProgress } from '../projects.ts';
import {
  confirmationKindForTask,
  isSupportedCheckTask,
  notifyProjectMembers,
} from './confirmations.ts';

export {
  confirmMonthlyRound,
  confirmProjectCheck,
  downloadRoundBulletin,
  uploadRoundBulletin,
} from './confirmations.ts';

/** 列出当前用户可见的检查类任务（含收入稽核） */
export async function listChecks(
  ctx: UseCaseContext,
  input: { projectSetId?: string; checkKind?: string },
) {
  const sets = await ctx.repos.projectSets.listProjectSets();
  const filteredSets = input.projectSetId ? sets.filter((s) => s.id === input.projectSetId) : sets;
  const seeAll = can(ctx.actor, 'PROJECT_VIEW_ALL');
  const memberProjectIds = seeAll
    ? null
    : new Set(await ctx.repos.projects.listMemberProjectIds(ctx.actor.id));

  const results = [];
  for (const set of filteredSets) {
    const [tasks, taskItems, projects] = await Promise.all([
      ctx.repos.tasks.listTasks(set.id),
      ctx.repos.tasks.listTaskItems(set.id),
      ctx.repos.projects.listProjects({ projectSetId: set.id }),
    ]);
    const visibleProjects = memberProjectIds
      ? projects.filter((p) => memberProjectIds.has(p.project.id))
      : projects;
    if (!seeAll && visibleProjects.length === 0) continue;

    for (const t of tasks) {
      if (!isSupportedCheckTask(t)) continue;
      const effectiveKind =
        t.taskKind === 'AFFAIR' && t.templateCode === 'INCOME_AUDIT'
          ? 'INCOME_AUDIT'
          : (t.checkKind ?? 'OUTCOME');
      if (input.checkKind && effectiveKind !== input.checkKind) continue;
      const rounds = await ctx.repos.checks.listRoundsByTask(t.id);
      const items = taskItems.filter((ti) => ti.taskId === t.id && !ti.removedAt);
      const completedCount = items.filter((i) => i.completedAt).length;
      results.push({
        id: t.id,
        projectSetId: set.id,
        projectSetName: set.name,
        name: t.name,
        templateCode: t.templateCode,
        taskKind: t.taskKind,
        checkKind: effectiveKind,
        startedAt: t.startedAt,
        roundCount: rounds.length,
        latestMonth: rounds.at(-1)?.month ?? null,
        totalProjects: items.length,
        completedProjects: completedCount,
      });
    }
  }
  return { checks: results };
}

/** 检查任务详情：评价项、轮次、各项目记录、确认状态与范围 */
export async function getCheckDetail(ctx: UseCaseContext, input: { taskId: string }) {
  const taskId = String(input.taskId);
  const task = await ctx.repos.tasks.findTask(taskId);
  if (!task || !isSupportedCheckTask(task)) {
    throw new DomainError('NOT_FOUND', '检查任务不存在');
  }
  const projectSet = await ctx.repos.projectSets.findProjectSetById(task.projectSetId);
  if (!projectSet) throw new DomainError('NOT_FOUND', '项目集不存在');

  const seeAll = can(ctx.actor, 'PROJECT_VIEW_ALL');
  const memberIds = seeAll
    ? null
    : new Set(await ctx.repos.projects.listMemberProjectIds(ctx.actor.id));

  const [evaluationItems, rounds, records, allTaskItems, setProjects] = await Promise.all([
    ctx.repos.checks.listEvaluationItemsByTask(taskId),
    ctx.repos.checks.listRoundsByTask(taskId),
    ctx.repos.checks.listRecordsByTask(taskId),
    ctx.repos.tasks.listTaskItems(task.projectSetId),
    ctx.repos.projects.listProjects({ projectSetId: task.projectSetId }),
  ]);

  const visibleProjects = setProjects
    .map((r) => r.project)
    .filter((p) => !memberIds || memberIds.has(p.id));
  if (!seeAll && visibleProjects.length === 0) {
    throw new DomainError('NOT_FOUND', '检查任务不存在');
  }
  const visibleProjectIds = new Set(visibleProjects.map((p) => p.id));
  const taskItems = allTaskItems.filter(
    (ti) => ti.taskId === taskId && !ti.removedAt && visibleProjectIds.has(ti.projectId),
  );
  const progressOf = await loadProjectProgress(
    ctx.repos,
    visibleProjects.map((p) => p.id),
  );

  const kind = confirmationKindForTask(task);
  const roundConfirmations = new Map<string, Confirmation[]>();
  const projectConfirmations = new Map<string, Confirmation[]>();
  if (kind === 'MONTHLY_CHECK_CONFIRMATION') {
    for (const r of rounds) {
      if (!r.confirmedAt) continue;
      roundConfirmations.set(r.id, [
        {
          id: r.id,
          kind: 'MONTHLY_CHECK_CONFIRMATION',
          targetType: 'CHECK_ROUND',
          targetId: r.id,
          projectId: null,
          result: 'CONFIRMED',
          basis: null,
          materials: [],
          note: r.bulletinNote,
          supersedesId: null,
          registeredBy: r.confirmedBy ?? '',
          registeredAt: r.confirmedAt,
        },
      ]);
    }
  } else {
    const rows = await ctx.repos.taskConclusions.listByTargets(
      'PROJECT',
      visibleProjects.map((p) => p.id),
    );
    for (const c of rows.filter((r) => r.kind === kind)) {
      const list = projectConfirmations.get(c.targetId) ?? [];
      list.push(c);
      projectConfirmations.set(c.targetId, list);
    }
  }

  const activeItems = evaluationItems.filter((e) => e.isActive);
  const roundSeqById = new Map(rounds.map((r) => [r.id, r.seq]));
  const visibleRecords = records.filter((r) => visibleProjectIds.has(r.projectId));
  const recordsByRound = new Map<string, CheckRecord[]>();
  for (const rec of visibleRecords) {
    const list = recordsByRound.get(rec.roundId) ?? [];
    list.push(rec);
    recordsByRound.set(rec.roundId, list);
  }

  const projectsView = visibleProjects.map((p) => {
    const pRecords = visibleRecords.filter((r) => r.projectId === p.id);
    const ti = taskItems.find((i) => i.projectId === p.id);
    const confs = projectConfirmations.get(p.id) ?? [];
    const currentConf = validConfirmation(confs) ?? null;
    const testResult =
      task.checkKind === 'ACCEPTANCE_TEST'
        ? acceptanceTestProjectResult(
            pRecords.map((r) => ({ seq: roundSeqById.get(r.roundId) ?? 0, results: r.results })),
            activeItems,
          )
        : null;
    const prog = progressOf(p.id);
    return {
      id: p.id,
      projectCode: p.projectCode,
      name: p.name,
      progress: prog,
      inMonthlyScope: isInMonthlyCheckScope(prog),
      inTask: Boolean(ti),
      completedAt: ti?.completedAt ?? null,
      acceptanceTestResult: testResult,
      confirmation: currentConf,
      confirmationHistory: confs,
    };
  });

  const roundsView = rounds.map((r) => {
    const confs = roundConfirmations.get(r.id) ?? [];
    const currentConf = validConfirmation(confs) ?? null;
    return {
      ...r,
      status: currentConf ? ('CONFIRMED' as const) : ('OPEN' as const),
      confirmation: currentConf,
      confirmationHistory: confs,
      records: recordsByRound.get(r.id) ?? [],
    };
  });

  return {
    task: {
      ...task,
      effectiveKind:
        task.taskKind === 'AFFAIR' && task.templateCode === 'INCOME_AUDIT'
          ? 'INCOME_AUDIT'
          : (task.checkKind ?? 'OUTCOME'),
    },
    projectSet,
    canManage: can(ctx.actor, 'PROJECT_MANAGE'),
    evaluationItems,
    rounds: roundsView,
    projects: projectsView,
  };
}

/** 开启检查轮次（月报按月、初验测试不限轮次、成果检查） */
export async function openCheckRound(
  ctx: UseCaseContext,
  input: { taskId: string; body: { month?: string | null; bulletinNote?: string | null } },
) {
  if (!can(ctx.actor, 'PROJECT_MANAGE')) {
    throw new DomainError('FORBIDDEN_ROLE', '当前账号无权开启检查轮次', 403);
  }
  const taskId = String(input.taskId);
  const task = await ctx.repos.tasks.findTask(taskId);
  if (!task || task.taskKind !== 'CHECK') {
    throw new DomainError('NOT_FOUND', '检查任务不存在');
  }

  const [existingRounds, existingRecords, evalItems, taskItems, setProjects] = await Promise.all([
    ctx.repos.checks.listRoundsByTask(taskId),
    ctx.repos.checks.listRecordsByTask(taskId),
    ctx.repos.checks.listEvaluationItemsByTask(taskId),
    ctx.repos.tasks.listTaskItems(task.projectSetId),
    ctx.repos.projects.listProjects({ projectSetId: task.projectSetId }),
  ]);

  const month =
    task.checkKind === 'MONTHLY' ? assertMonthlyRoundMonth(input.body.month, existingRounds) : null;
  const nextSeq = (existingRounds.at(-1)?.seq ?? 0) + 1;
  const activeProjectIds = new Set(
    taskItems.filter((ti) => ti.taskId === taskId && !ti.removedAt).map((ti) => ti.projectId),
  );

  let targetProjectIds: string[] = [];
  if (task.checkKind === 'MONTHLY') {
    const allIds = setProjects.map((p) => p.project.id);
    const progressOf = await loadProjectProgress(ctx.repos, allIds);
    targetProjectIds = allIds.filter((pid) => isInMonthlyCheckScope(progressOf(pid)));
  } else if (task.checkKind === 'ACCEPTANCE_TEST') {
    const confirmed = new Set(
      await ctx.repos.taskConclusions.listInitialTestConfirmedProjectIds([...activeProjectIds]),
    );
    const activeEval = evalItems.filter((e) => e.isActive);
    const seqByRound = new Map(existingRounds.map((r) => [r.id, r.seq]));
    if (nextSeq === 1) {
      targetProjectIds = [...activeProjectIds].filter((pid) => !confirmed.has(pid));
    } else {
      targetProjectIds = [...activeProjectIds].filter((pid) => {
        if (confirmed.has(pid)) return false;
        const pRecs = existingRecords
          .filter((r) => r.projectId === pid)
          .map((r) => ({ seq: seqByRound.get(r.roundId) ?? 0, results: r.results }));
        return acceptanceTestProjectResult(pRecs, activeEval) !== 'PASSED';
      });
      if (targetProjectIds.length === 0) {
        throw new DomainError(
          'INVALID_STATE_TRANSITION',
          '所有项目均已全部通过或已确认，无需再开复测轮次',
        );
      }
    }
  } else {
    targetProjectIds = [...activeProjectIds];
  }

  const now = new Date().toISOString();
  const roundId = crypto.randomUUID();
  const bulletinNote = normalizeConfirmationNote(input.body.bulletinNote, '说明');
  const records: CheckRecord[] = targetProjectIds.map((projectId) => ({
    id: crypto.randomUUID(),
    roundId,
    taskId,
    projectId,
    results: {},
    outcomeEntries: [],
    note: null,
    status: 'PENDING',
    evaluatedBy: null,
    evaluatedAt: null,
    updatedAt: now,
  }));

  await ctx.repos.runInTx(async (tx) => {
    await tx.checks.createRound({
      id: roundId,
      taskId,
      seq: nextSeq,
      month,
      bulletinNote,
      bulletinFile: null,
      confirmedBy: null,
      confirmedAt: null,
      openedBy: ctx.actor.id,
      openedAt: now,
    });
    if (records.length > 0) {
      await tx.checks.createRecords(records);
    }
    if (!task.startedAt) {
      await tx.tasks.setTaskStartedAt(taskId, now);
    }
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CHECK_ROUND_OPENED',
      targetType: 'CHECK_ROUND',
      targetId: roundId,
      diffSnapshot: { taskId, seq: nextSeq, month, projectCount: targetProjectIds.length },
      clientIp: ctx.clientIp,
    });
  });

  await notifyProjectMembers(ctx, targetProjectIds, {
    kind: 'CHECK_ROUND_OPENED',
    title:
      task.checkKind === 'MONTHLY' ? `请提交 ${month} 月报` : `${task.name}第 ${nextSeq} 轮已开始`,
    body:
      task.checkKind === 'MONTHLY'
        ? `项目集已发起 ${month} 月报检查，请及时提交本项目月报。`
        : `${task.name}第 ${nextSeq} 轮已开启，请关注并配合提交相关材料。`,
    targetType: 'CHECK_TASK',
    targetId: taskId,
  });

  return { roundId, seq: nextSeq, month, projectCount: targetProjectIds.length };
}

/** 记录单个项目的检查结果 */
export async function recordCheckResult(
  ctx: UseCaseContext,
  input: {
    recordId: string;
    body: {
      results?: Record<string, string>;
      outcomeEntries?: OutcomeEntry[];
      note?: string | null;
      markUnsubmitted?: boolean;
    };
  },
) {
  if (!can(ctx.actor, 'PROJECT_MANAGE')) {
    throw new DomainError('FORBIDDEN_ROLE', '当前账号无权记录检查结果', 403);
  }
  const record = await ctx.repos.checks.findRecord(String(input.recordId));
  if (!record) throw new DomainError('NOT_FOUND', '检查记录不存在');
  const task = await ctx.repos.tasks.findTask(record.taskId);
  if (!task || task.taskKind !== 'CHECK') throw new DomainError('NOT_FOUND', '检查任务不存在');

  if (task.checkKind === 'MONTHLY') {
    const round = await ctx.repos.checks.findRound(record.roundId);
    if (round?.confirmedAt) {
      throw new DomainError('INVALID_STATE_TRANSITION', '该月报轮次已确认，不能修改评价结果');
    }
  }

  const evalItems = await ctx.repos.checks.listEvaluationItemsByTask(record.taskId);
  let results: Record<string, string>;
  if (input.body.markUnsubmitted && task.checkKind === 'MONTHLY') {
    results = {};
    for (const item of evalItems.filter((e) => e.isActive)) {
      results[item.code] = item.options.includes('未提交')
        ? '未提交'
        : (item.options.at(-1) ?? '未提交');
    }
  } else {
    results = normalizeCheckResults(input.body.results, evalItems);
  }
  const outcomeEntries =
    task.checkKind === 'OUTCOME' ? normalizeOutcomeEntries(input.body.outcomeEntries) : [];
  const note = normalizeConfirmationNote(input.body.note, '说明');
  const now = new Date().toISOString();

  await ctx.repos.runInTx(async (tx) => {
    await tx.checks.updateRecord(record.id, {
      results,
      outcomeEntries,
      note,
      status: 'EVALUATED',
      evaluatedBy: ctx.actor.id,
      evaluatedAt: now,
    });
    await tx.audit.recordAuditLog({
      traceId: ctx.traceId,
      actorId: ctx.actor.id,
      actorRole: actorRoleOf(ctx.actor),
      action: 'CHECK_RECORD_SAVED',
      targetType: 'CHECK_RECORD',
      targetId: record.id,
      diffSnapshot: {
        taskId: record.taskId,
        roundId: record.roundId,
        projectId: record.projectId,
        results,
        outcomeCount: outcomeEntries.length,
      },
      clientIp: ctx.clientIp,
    });
  });

  const updated = await ctx.repos.checks.findRecord(record.id);
  return { record: updated! };
}
