import { describe, expect, test } from 'bun:test';
import {
  DomainError,
  assertTaskAdjustable,
  isTaskLocked,
  normalizeDispatchParams,
  planDispatch,
  projectTaskStatus,
  validateDispatchTasks,
  type DispatchProject,
} from '../src/index.ts';

/** 项目都在 DEPT_BIZ / IND_MFG，负责人 owner；专家默认不同部门、不同行业。 */
const project = (id: string, patch: Partial<DispatchProject> = {}): DispatchProject => ({
  id,
  avoidance: { deptCode: 'DEPT_BIZ', industryCode: 'IND_MFG', ownerId: 'owner' },
  memberIds: new Set(['owner']),
  lockedAssigneeIds: [],
  ...patch,
});

const expert = (id: string, patch: { deptCode?: string; industryCode?: string } = {}) => ({
  id,
  deptCode: patch.deptCode ?? 'DEPT_QA',
  industryCode: patch.industryCode ?? 'IND_FIN',
});

const counts = (tasks: Array<{ assigneeUserId: string; projectIds: string[] }>) =>
  Object.fromEntries(tasks.map((t) => [t.assigneeUserId, t.projectIds.length]));

const coverage = (tasks: Array<{ assigneeUserId: string; projectIds: string[] }>) => {
  const m = new Map<string, number>();
  for (const t of tasks) for (const p of t.projectIds) m.set(p, (m.get(p) ?? 0) + 1);
  return m;
};

describe('v6 P4.4 dispatch rules', () => {
  test('normalizeDispatchParams bounds the per-project count and accepts an empty cap', () => {
    expect(normalizeDispatchParams({ expertsPerProject: 3 })).toEqual({
      expertsPerProject: 3,
      maxProjectsPerExpert: null,
    });
    expect(normalizeDispatchParams({ expertsPerProject: 2, maxProjectsPerExpert: '' })).toEqual({
      expertsPerProject: 2,
      maxProjectsPerExpert: null,
    });
    expect(normalizeDispatchParams({ expertsPerProject: 2, maxProjectsPerExpert: 4 })).toEqual({
      expertsPerProject: 2,
      maxProjectsPerExpert: 4,
    });
    expect(() => normalizeDispatchParams({ expertsPerProject: 0 })).toThrow(DomainError);
    expect(() => normalizeDispatchParams({ expertsPerProject: 21 })).toThrow(DomainError);
    expect(() => normalizeDispatchParams({ expertsPerProject: 1.5 })).toThrow(DomainError);
    expect(() =>
      normalizeDispatchParams({ expertsPerProject: 2, maxProjectsPerExpert: 0 }),
    ).toThrow(DomainError);
  });

  test('every project gets the requested number of experts, spread evenly', () => {
    const projects = ['p1', 'p2', 'p3', 'p4'].map((id) => project(id));
    const candidates = ['e1', 'e2', 'e3', 'e4'].map((id) => expert(id));
    const draft = planDispatch({
      projects,
      candidates,
      params: { expertsPerProject: 2, maxProjectsPerExpert: null },
    });
    expect(draft.unfilledProjectIds).toEqual([]);
    expect(draft.conflicts).toEqual([]);
    for (const p of projects) expect(coverage(draft.tasks).get(p.id)).toBe(2);
    expect(Object.values(counts(draft.tasks))).toEqual([2, 2, 2, 2]);
    // 同一输入得到同一预案
    expect(
      planDispatch({
        projects,
        candidates,
        params: { expertsPerProject: 2, maxProjectsPerExpert: null },
      }),
    ).toEqual(draft);
  });

  test('the per-expert cap is respected and leftovers are reported as unfilled', () => {
    const projects = ['p1', 'p2', 'p3'].map((id) => project(id));
    const draft = planDispatch({
      projects,
      candidates: [expert('e1'), expert('e2')],
      params: { expertsPerProject: 2, maxProjectsPerExpert: 2 },
    });
    expect(Object.values(counts(draft.tasks))).toEqual([2, 2]);
    // 6 个名额、只有 4 个：前两个项目排满，第三个没人可排
    expect(draft.unfilledProjectIds).toEqual(['p3']);
  });

  test('avoidance hits are excluded and listed as conflicts', () => {
    const projects = [project('p1', { memberIds: new Set(['owner', 'e3']) })];
    const draft = planDispatch({
      projects,
      candidates: [
        expert('e1', { industryCode: 'IND_MFG' }), // 同行业
        expert('e2', { deptCode: 'DEPT_BIZ' }), // 同部门
        expert('e3'), // 项目成员
        expert('e4'),
      ],
      params: { expertsPerProject: 1, maxProjectsPerExpert: null },
    });
    expect(draft.tasks).toEqual([{ assigneeUserId: 'e4', projectIds: ['p1'] }]);
    expect(draft.conflicts.map((c) => c.userId).sort()).toEqual(['e1', 'e2', 'e3']);
  });

  test('projects with the fewest eligible experts are served first', () => {
    // p2 只有 e1 可选；p1 两人都可选。上限 1 时 e1 必须留给 p2。
    const projects = [project('p1'), project('p2', { memberIds: new Set(['owner', 'e2']) })];
    const draft = planDispatch({
      projects,
      candidates: [expert('e1'), expert('e2')],
      params: { expertsPerProject: 1, maxProjectsPerExpert: 1 },
    });
    expect(draft.unfilledProjectIds).toEqual([]);
    expect(draft.tasks).toEqual([
      { assigneeUserId: 'e1', projectIds: ['p2'] },
      { assigneeUserId: 'e2', projectIds: ['p1'] },
    ]);
  });

  test('locked experts count toward the project and toward their own cap', () => {
    // 每项目 3 人、每人 3 个项目；e1 在锁定任务里已有 3 个项目，不会再被排到。
    const projects = [project('p1', { lockedAssigneeIds: ['e2'] }), project('p2')];
    const draft = planDispatch({
      projects,
      candidates: ['e1', 'e2', 'e3', 'e4', 'e5'].map((id) => expert(id)),
      params: { expertsPerProject: 3, maxProjectsPerExpert: 3 },
      lockedLoads: new Map([
        ['e1', 3],
        ['e2', 1],
      ]),
    });
    const cov = coverage(draft.tasks);
    expect(cov.get('p1')).toBe(2); // 已有锁定的 e2，只补 2 人
    expect(cov.get('p2')).toBe(3);
    expect(draft.tasks.some((t) => t.assigneeUserId === 'e1')).toBe(false);
    expect(
      draft.tasks.find((t) => t.assigneeUserId === 'e2')?.projectIds.includes('p1') ?? false,
    ).toBe(false);
    expect(draft.unfilledProjectIds).toEqual([]);
  });

  test('validateDispatchTasks merges rows per assignee and refuses conflicts', () => {
    const projects = new Map([
      ['p1', project('p1', { lockedAssigneeIds: ['e9'] })],
      ['p2', project('p2')],
    ]);
    const people = new Map([
      ['e1', { ...expert('e1'), displayName: '甲' }],
      ['e2', { ...expert('e2', { industryCode: 'IND_MFG' }), displayName: '乙' }],
      ['e9', { ...expert('e9'), displayName: '锁' }],
    ]);
    const merged = validateDispatchTasks({
      tasks: [
        { assigneeUserId: 'e1', projectIds: ['p1'] },
        { assigneeUserId: 'e1', projectIds: ['p2', 'p1'] },
      ],
      projects,
      people,
    });
    expect(merged).toEqual([{ assigneeUserId: 'e1', projectIds: ['p1', 'p2'] }]);

    const conflict = (() => {
      try {
        validateDispatchTasks({
          tasks: [{ assigneeUserId: 'e2', projectIds: ['p2'] }],
          projects,
          people,
        });
      } catch (err) {
        return err as DomainError;
      }
      return null;
    })();
    expect(conflict?.code).toBe('AVOIDANCE_CONFLICT');
    expect(conflict?.httpStatus).toBe(409);

    expect(() =>
      validateDispatchTasks({
        tasks: [{ assigneeUserId: 'e9', projectIds: ['p1'] }],
        projects,
        people,
      }),
    ).toThrow(DomainError);
    expect(() =>
      validateDispatchTasks({
        tasks: [{ assigneeUserId: 'e1', projectIds: ['p3'] }],
        projects,
        people,
      }),
    ).toThrow(DomainError);
    expect(() =>
      validateDispatchTasks({
        tasks: [{ assigneeUserId: 'x', projectIds: ['p1'] }],
        projects,
        people,
      }),
    ).toThrow(DomainError);
  });

  test('validateDispatchTasks with limits refuses hand edits past the head count or cap', () => {
    const projects = new Map([
      ['p1', project('p1', { lockedAssigneeIds: ['e9'] })],
      ['p2', project('p2')],
    ]);
    const people = new Map([
      ['e1', { ...expert('e1'), displayName: '甲' }],
      ['e2', { ...expert('e2'), displayName: '乙' }],
    ]);
    const limits = {
      params: { expertsPerProject: 2, maxProjectsPerExpert: 2 },
      keptLoads: new Map([['e1', 1]]),
    };
    // 甲已占 1 个，再分 1 个正好到上限；p1 锁定 1 人 + 甲 = 2 人，满足要求
    expect(
      validateDispatchTasks({
        tasks: [{ assigneeUserId: 'e1', projectIds: ['p1'] }],
        projects,
        people,
        limits,
      }),
    ).toEqual([{ assigneeUserId: 'e1', projectIds: ['p1'] }]);

    const catchErr = (fn: () => unknown) => {
      try {
        fn();
      } catch (err) {
        return err as DomainError;
      }
      return null;
    };
    // 甲再分 2 个：1 + 2 = 3，超过上限 2
    const over = catchErr(() =>
      validateDispatchTasks({
        tasks: [{ assigneeUserId: 'e1', projectIds: ['p1', 'p2'] }],
        projects,
        people,
        limits,
      }),
    );
    expect(over?.code).toBe('VALIDATION_ERROR');
    expect(over?.message).toContain('甲');
    expect((over!.details as any).overloaded).toEqual([{ userId: 'e1', count: 3, limit: 2 }]);

    // p1 锁定 1 人，再加甲、乙两人 = 3 人，超过每个项目 2 人
    const staffed = catchErr(() =>
      validateDispatchTasks({
        tasks: [
          { assigneeUserId: 'e1', projectIds: ['p1'] },
          { assigneeUserId: 'e2', projectIds: ['p1'] },
        ],
        projects,
        people,
        limits,
      }),
    );
    expect((staffed!.details as any).overstaffed).toEqual([
      { projectId: 'p1', count: 3, limit: 2 },
    ]);

    // 人数不足不拦（由预览列出），不限上限时也不拦负荷
    expect(
      validateDispatchTasks({
        tasks: [{ assigneeUserId: 'e2', projectIds: ['p1', 'p2'] }],
        projects,
        people,
        limits: { ...limits, params: { expertsPerProject: 2, maxProjectsPerExpert: null } },
      }),
    ).toHaveLength(1);
  });

  test('task status, lock and adjustability are derived from its projects', () => {
    expect(projectTaskStatus('OPEN', [true, true])).toBe('DONE');
    expect(projectTaskStatus('DONE', [true, false])).toBe('OPEN');
    expect(projectTaskStatus('OPEN', [])).toBe('OPEN');
    expect(projectTaskStatus('CANCELLED', [true])).toBe('CANCELLED');

    expect(isTaskLocked({ projectIds: ['p1', 'p2'] }, new Set(['p2']))).toBe(true);
    expect(isTaskLocked({ projectIds: ['p1'] }, new Set(['p2']))).toBe(false);

    expect(() => assertTaskAdjustable({ status: 'OPEN' }, false)).not.toThrow();
    expect(() => assertTaskAdjustable({ status: 'OPEN' }, true)).toThrow(DomainError);
    expect(() => assertTaskAdjustable({ status: 'CANCELLED' }, false)).toThrow(DomainError);
  });
});
