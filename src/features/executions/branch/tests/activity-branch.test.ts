import { describe, expect, test } from 'bun:test';
import type { ActivityExecution } from '../../../../api/executions.ts';
import {
  branchCounts,
  canCreateNextExecution,
  createdExecutionMessage,
  executionActions,
  expertsLine,
  inFlightExecutions,
  parentsWithActiveChild,
  rubricItemCount,
  type ViewerCaps,
} from '../activity-branch.ts';

type Expert = ActivityExecution['experts'][number];
const ex = (p: Partial<ActivityExecution>) =>
  ({
    id: 'e',
    parentExecutionId: null,
    isRevoked: false,
    lifecycleStatus: 'COMPLETED',
    experts: [],
    ...p,
  }) as unknown as ActivityExecution;
const expert = (p: Partial<Expert>) =>
  ({ userId: 'u1', displayName: '张三', industryCode: 'IT', status: 'ASSIGNED', ...p }) as Expert;

const orchestrator: ViewerCaps = { canOrchestrate: true, scoreBlind: false, userId: 'admin' };
const blindViewer: ViewerCaps = { canOrchestrate: false, scoreBlind: true, userId: 'u1' };

describe('主链与末端', () => {
  // e1 → e2(撤回) ; e1 → e3 → e4
  const chain = [
    ex({ id: 'e1' }),
    ex({ id: 'e2', parentExecutionId: 'e1', isRevoked: true }),
    ex({ id: 'e3', parentExecutionId: 'e1' }),
    ex({ id: 'e4', parentExecutionId: 'e3', lifecycleStatus: 'SCORING' }),
  ];
  test('只有未撤回的子节点才让父节点不再是末端', () => {
    expect([...parentsWithActiveChild(chain)].sort()).toEqual(['e1', 'e3']);
  });
  test('计数：总节点、主链、撤回旁枝', () => {
    expect(branchCounts(chain)).toEqual({ total: 4, main: 3, revoked: 1 });
  });
  test('进行中节点只看未撤回的', () => {
    const r = inFlightExecutions(chain);
    expect(r.scoring?.id).toBe('e4');
    expect(r.preparing).toBeNull();
    expect(r.hasInFlight).toBe(true);
    expect(
      inFlightExecutions([ex({ lifecycleStatus: 'PREPARING', isRevoked: true })]).hasInFlight,
    ).toBe(false);
  });
});

describe('canCreateNextExecution', () => {
  test('待评或可重评、能编排、无进行中节点时才能创建', () => {
    expect(canCreateNextExecution('PENDING', true, false)).toBe(true);
    expect(canCreateNextExecution('FAILED_RETRYABLE', true, false)).toBe(true);
    expect(canCreateNextExecution('PASSED', true, false)).toBe(false);
    expect(canCreateNextExecution('PENDING', false, false)).toBe(false);
    expect(canCreateNextExecution('PENDING', true, true)).toBe(false);
  });
});

describe('executionActions', () => {
  test('只有主链末端的已出分节点能末端撤回', () => {
    const parents = new Set(['e1']);
    expect(executionActions(ex({ id: 'e1' }), orchestrator, parents).leafRevoke).toBe(false);
    expect(executionActions(ex({ id: 'e3' }), orchestrator, parents).leafRevoke).toBe(true);
    expect(
      executionActions(ex({ id: 'e3', isRevoked: true }), orchestrator, parents).leafRevoke,
    ).toBe(false);
  });
  test('打分中：编排者可看进度、不能作废；被指派的有效专家可去打分', () => {
    const exec = ex({
      lifecycleStatus: 'SCORING',
      experts: [expert({ userId: 'u1' }), expert({ userId: 'u2', status: 'REPLACED' })],
    });
    const a = executionActions(exec, orchestrator, new Set());
    expect([a.manage, a.voidPreparing, a.score, a.leafRevoke]).toEqual([true, false, false, false]);
    const me: ViewerCaps = { canOrchestrate: false, scoreBlind: false, userId: 'u1' };
    expect(executionActions(exec, me, new Set()).score).toBe(true);
    const replaced: ViewerCaps = { ...me, userId: 'u2' };
    expect(executionActions(exec, replaced, new Set()).score).toBe(false);
  });
  test('筹备中：编排者可以作废筹备，其他人不能', () => {
    const exec = ex({ lifecycleStatus: 'PREPARING', outcome: null });
    expect(executionActions(exec, orchestrator, new Set()).voidPreparing).toBe(true);
    const viewer: ViewerCaps = { canOrchestrate: false, scoreBlind: false, userId: 'u1' };
    expect(executionActions(exec, viewer, new Set()).voidPreparing).toBe(false);
    expect(
      executionActions({ ...exec, isRevoked: true }, orchestrator, new Set()).voidPreparing,
    ).toBe(false);
  });
  test('盲评角色看不到结果与导出，也不去打分', () => {
    const done = executionActions(ex({}), blindViewer, new Set());
    expect([done.viewResult, done.exportResult]).toEqual([false, false]);
    const scoring = ex({ lifecycleStatus: 'SCORING', experts: [expert({ userId: 'u1' })] });
    expect(executionActions(scoring, blindViewer, new Set()).score).toBe(false);
  });
  test('已撤回的已出分节点可看结果但不导出', () => {
    const a = executionActions(ex({ isRevoked: true }), orchestrator, new Set());
    expect([a.viewResult, a.exportResult]).toEqual([true, false]);
  });
});

describe('展示用小规则', () => {
  test('评估项数', () => {
    expect(rubricItemCount({ rubricSnapshot: undefined } as never)).toBe(0);
    expect(
      rubricItemCount({
        rubricSnapshot: { dimensions: [{ items: [{}, {}] }, { items: [{}] }] },
      } as never),
    ).toBe(3);
  });
  test('专家名单标注已替换，有效人数不算替换的', () => {
    expect(expertsLine(undefined)).toEqual({ activeCount: 0, text: '暂未指定专家' });
    expect(
      expertsLine([
        expert({}),
        expert({ displayName: '李四', industryCode: 'ENERGY', status: 'REPLACED' }),
      ]),
    ).toEqual({ activeCount: 1, text: '张三(IT)，李四(ENERGY·已替换)' });
  });
  test('创建提示', () => {
    expect(createdExecutionMessage(2, true)).toBe('已创建并正式启动第 2 次评审。');
    expect(createdExecutionMessage(1, false)).toContain('第 1 次评审「筹备中 (PREPARING)」');
  });
});
