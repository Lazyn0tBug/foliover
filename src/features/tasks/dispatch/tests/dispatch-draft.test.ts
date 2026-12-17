import { describe, expect, test } from 'bun:test';
import type { DispatchPreview } from '../../../../api/tasks.ts';
import {
  activeTasks,
  addToDraft,
  addableProjects,
  avoidedPairs,
  canCancelTask,
  candidateIdsForPreview,
  capText,
  clampPerProject,
  confirmedMessage,
  coverage,
  draftFromPreview,
  nameLookup,
  paramsFromForm,
  planFromDraft,
  projectLabelLookup,
  removeFromDraft,
  shortProjects,
  toggleExcluded,
  type TaskViewRow,
} from '../dispatch-draft.ts';

type Project = DispatchPreview['projects'][number];
const project = (projectId: string, lockedAssigneeIds: string[] = [], projectCode?: string) =>
  ({ projectId, lockedAssigneeIds, projectCode, name: `名${projectId}` }) as Project;
const preview = (p: Partial<DispatchPreview>) =>
  ({
    params: { expertsPerProject: 2, maxProjectsPerExpert: null },
    projectIds: [],
    projects: [],
    tasks: [],
    candidates: [],
    conflicts: [],
    replacedTaskIds: [],
    ...p,
  }) as DispatchPreview;
const row = (p: Record<string, unknown>) =>
  ({
    task: { id: 't', status: 'OPEN', assigneeId: 'u' },
    locked: false,
    projects: [],
    assignee: null,
    ...p,
  }) as unknown as TaskViewRow;

describe('参数', () => {
  test('上限留空或空白为不限', () => {
    expect(paramsFromForm(3, '')).toEqual({ expertsPerProject: 3, maxProjectsPerExpert: null });
    expect(paramsFromForm(3, '  ')).toEqual({ expertsPerProject: 3, maxProjectsPerExpert: null });
    expect(paramsFromForm(2, '5')).toEqual({ expertsPerProject: 2, maxProjectsPerExpert: 5 });
  });
  test('上限回填与专家数下限', () => {
    expect(capText({ maxProjectsPerExpert: null })).toBe('');
    expect(capText({ maxProjectsPerExpert: 4 })).toBe('4');
    expect(clampPerProject('0')).toBe(1);
    expect(clampPerProject('abc')).toBe(1);
    expect(clampPerProject('5')).toBe(5);
  });
});

describe('candidateIdsForPreview', () => {
  const roster = [{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }];
  test('还没有名单或没有取消勾选时不限定', () => {
    expect(candidateIdsForPreview([], new Set(['a']))).toBeUndefined();
    expect(candidateIdsForPreview(roster, new Set())).toBeUndefined();
  });
  test('有取消勾选时只用勾选的人', () => {
    expect(candidateIdsForPreview(roster, new Set(['b']))).toEqual(['a', 'c']);
  });
});

describe('草稿', () => {
  test('预案转草稿是拷贝，改草稿不影响预案', () => {
    const pv = preview({ tasks: [{ assigneeUserId: 'u1', projectIds: ['p1'] }] as never });
    const draft = draftFromPreview(pv);
    const next = addToDraft(draft, 'u1', 'p2');
    expect(next.get('u1')).toEqual(['p1', 'p2']);
    expect(draft.get('u1')).toEqual(['p1']);
    expect(pv.tasks[0]?.projectIds).toEqual(['p1']);
  });
  test('重复加不重复；移出后保留空列表', () => {
    const draft = new Map([['u1', ['p1']]]);
    expect(addToDraft(draft, 'u1', 'p1').get('u1')).toEqual(['p1']);
    expect(addToDraft(draft, 'u2', 'p1').get('u2')).toEqual(['p1']);
    expect(removeFromDraft(draft, 'u1', 'p1').get('u1')).toEqual([]);
  });
  test('提交计划：移空的专家不生成任务', () => {
    const pv = preview({ projectIds: ['p1', 'p2'] });
    const plan = planFromDraft(
      'r1',
      pv,
      new Map([
        ['u1', ['p1']],
        ['u2', []],
      ]),
    );
    expect(plan).toEqual({
      sourceRef: { type: 'REVIEW', id: 'r1' },
      params: pv.params,
      projectIds: ['p1', 'p2'],
      tasks: [{ assigneeUserId: 'u1', projectIds: ['p1'] }],
    });
  });
});

describe('人数与可加项目', () => {
  const pv = preview({
    projects: [project('p1', ['locked']), project('p2')],
    conflicts: [{ userId: 'u1', projectId: 'p2' }] as never,
  });
  test('人数含锁定任务中的专家；不足的项目列出', () => {
    const cov = coverage(pv, new Map([['u1', ['p1']]]));
    expect(cov.get('p1')).toBe(2);
    expect(cov.get('p2')).toBe(0);
    expect(shortProjects(pv, cov).map((p) => p.projectId)).toEqual(['p2']);
  });
  test('可加项目：排除已在草稿、已锁定在该项目、要回避的组合', () => {
    const avoided = avoidedPairs(pv);
    expect(addableProjects(pv.projects, 'u1', [], avoided).map((p) => p.projectId)).toEqual(['p1']);
    expect(addableProjects(pv.projects, 'locked', [], avoided).map((p) => p.projectId)).toEqual([
      'p2',
    ]);
    expect(addableProjects(pv.projects, 'u2', ['p2'], avoided).map((p) => p.projectId)).toEqual([
      'p1',
    ]);
  });
  test('没有预案时不回避、不计人数', () => {
    expect(avoidedPairs(null).size).toBe(0);
    expect(shortProjects(null, new Map())).toEqual([]);
  });
});

describe('显示名', () => {
  test('专家名：多处来源合并，找不到显示 id', () => {
    const nameOf = nameLookup(
      [{ userId: 'a', displayName: '甲' }],
      preview({ candidates: [{ userId: 'b', displayName: '乙' }] as never }),
      [row({ assignee: { id: 'c', displayName: '丙' } })],
    );
    expect(['a', 'b', 'c', 'x'].map(nameOf)).toEqual(['甲', '乙', '丙', 'x']);
  });
  test('项目名：编号优先，其次名称', () => {
    const label = projectLabelLookup(preview({ projects: [project('p1', [], 'P-001')] }), [
      row({ projects: [{ projectId: 'p2', name: '项目二' }] }),
    ]);
    expect(['p1', 'p2', 'p3'].map(label)).toEqual(['P-001', '项目二', 'p3']);
  });
});

describe('任务列表与提示', () => {
  test('已取消的任务不显示；锁定或已完成的不能取消', () => {
    const open = row({});
    const cancelled = row({ task: { id: 't2', status: 'CANCELLED' } });
    expect(activeTasks([open, cancelled])).toEqual([open]);
    expect(canCancelTask(open, false)).toBe(true);
    expect(canCancelTask(open, true)).toBe(false);
    expect(canCancelTask(row({ locked: true }), false)).toBe(false);
    expect(canCancelTask(row({ task: { id: 't', status: 'DONE' } }), false)).toBe(false);
  });
  test('候选勾选切换', () => {
    const ex = new Set(['a']);
    expect([...toggleExcluded(ex, 'a', true)]).toEqual([]);
    expect([...toggleExcluded(ex, 'b', false)].sort()).toEqual(['a', 'b']);
    expect([...ex]).toEqual(['a']);
  });
  test('确认提示', () => {
    expect(confirmedMessage({ taskIds: ['1', '2'], cancelledTaskCount: 0 })).toBe(
      '已分派 2 个任务并通知专家。',
    );
    expect(confirmedMessage({ taskIds: ['1'], cancelledTaskCount: 3 })).toBe(
      '已分派 1 个任务并通知专家，取消 3 个旧任务。',
    );
  });
});
