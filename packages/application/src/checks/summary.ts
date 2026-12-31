/**
 * 单项目检查结果汇总（用于初验/终验评审的客观数据录入参考区与项目详情）。
 */
import { acceptanceTestProjectResult } from '../../../domain/src/check/rules.ts';
import { validConfirmation } from '../../../domain/src/tasks/confirmations.ts';
import type { UseCaseContext } from '../context.ts';
import { assertCanViewProject } from '../review-shared.ts';

export async function getProjectCheckSummary(ctx: UseCaseContext, input: { projectId: string }) {
  const projectId = String(input.projectId);
  const project = await assertCanViewProject(ctx.repos, ctx.actor, projectId);

  const [tasks, records, confirmations] = await Promise.all([
    project.projectSetId ? ctx.repos.tasks.listTasks(project.projectSetId) : Promise.resolve([]),
    ctx.repos.checks.listRecordsByProject(projectId),
    ctx.repos.taskConclusions.listByProject(projectId),
  ]);

  const initialTestTask = tasks.find(
    (t) => t.taskKind === 'CHECK' && t.checkKind === 'ACCEPTANCE_TEST',
  );
  const outcomeTask = tasks.find((t) => t.taskKind === 'CHECK' && t.checkKind === 'OUTCOME');
  const monthlyTask = tasks.find((t) => t.taskKind === 'CHECK' && t.checkKind === 'MONTHLY');

  // 初验测试汇总
  let initialTest = null;
  if (initialTestTask) {
    const [rounds, evalItems] = await Promise.all([
      ctx.repos.checks.listRoundsByTask(initialTestTask.id),
      ctx.repos.checks.listEvaluationItemsByTask(initialTestTask.id),
    ]);
    const seqByRound = new Map(rounds.map((r) => [r.id, r.seq]));
    const pRecs = records
      .filter((r) => r.taskId === initialTestTask.id)
      .map((r) => ({ ...r, seq: seqByRound.get(r.roundId) ?? 0 }))
      .sort((a, b) => a.seq - b.seq);
    const conf = validConfirmation(
      confirmations.filter((c) => c.kind === 'INITIAL_TEST_CONFIRMATION'),
    );
    initialTest = {
      taskId: initialTestTask.id,
      taskName: initialTestTask.name,
      evaluationItems: evalItems.filter((e) => e.isActive),
      rounds: pRecs.map((r) => ({
        roundId: r.roundId,
        seq: r.seq,
        status: r.status,
        results: r.results,
        note: r.note,
        evaluatedAt: r.evaluatedAt,
      })),
      currentResult: acceptanceTestProjectResult(
        pRecs,
        evalItems.filter((e) => e.isActive),
      ),
      confirmation: conf ?? null,
    };
  }

  // 成果检查汇总
  let outcomeCheck = null;
  if (outcomeTask) {
    const rounds = await ctx.repos.checks.listRoundsByTask(outcomeTask.id);
    const seqByRound = new Map(rounds.map((r) => [r.id, r.seq]));
    const pRecs = records
      .filter((r) => r.taskId === outcomeTask.id)
      .map((r) => ({ ...r, seq: seqByRound.get(r.roundId) ?? 0 }))
      .sort((a, b) => a.seq - b.seq);
    const latest = pRecs.at(-1) ?? null;
    const conf = validConfirmation(
      confirmations.filter((c) => c.kind === 'OUTCOME_CHECK_CONFIRMATION'),
    );
    outcomeCheck = {
      taskId: outcomeTask.id,
      taskName: outcomeTask.name,
      entries: latest?.outcomeEntries ?? [],
      note: latest?.note ?? null,
      evaluatedAt: latest?.evaluatedAt ?? null,
      confirmation: conf ?? null,
    };
  }

  // 收入稽核汇总
  const incomeConf = validConfirmation(
    confirmations.filter((c) => c.kind === 'INCOME_AUDIT_CONFIRMATION'),
  );
  const incomeAudit = {
    confirmation: incomeConf ?? null,
  };

  // 月报汇总
  let monthlyChecks: Array<{
    roundId: string;
    month: string | null;
    status: string;
    results: Record<string, string>;
    note: string | null;
  }> = [];
  if (monthlyTask) {
    const rounds = await ctx.repos.checks.listRoundsByTask(monthlyTask.id);
    const monthByRound = new Map(rounds.map((r) => [r.id, r.month]));
    monthlyChecks = records
      .filter((r) => r.taskId === monthlyTask.id)
      .map((r) => ({
        roundId: r.roundId,
        month: monthByRound.get(r.roundId) ?? null,
        status: r.status,
        results: r.results,
        note: r.note,
      }))
      .sort((a, b) => (b.month ?? '').localeCompare(a.month ?? ''));
  }

  return {
    projectId,
    initialTest,
    outcomeCheck,
    incomeAudit,
    monthlyChecks,
  };
}
