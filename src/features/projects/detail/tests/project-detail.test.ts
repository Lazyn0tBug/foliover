import { describe, expect, test } from 'bun:test';
import type { ProjectActivity } from '../../../../api/projects.ts';
import {
  activityMaterials,
  canEditProject,
  currentExecutionActions,
  defaultNewActivityStage,
  hasAnyMaterials,
  materialCounts,
  projectProgressMeta,
  stageGroups,
} from '../project-detail.ts';

const stage = (stageCode: string, sortOrder: number) =>
  ({ stageCode, sortOrder, name: stageCode }) as never;
const act = (p: Partial<ProjectActivity>) =>
  ({ id: 'a', stageCode: 'S1', sortOrder: 0, materials: [], ...p }) as ProjectActivity;
const mat = (isOnline: boolean) => ({ id: 'm', title: 't', isOnline }) as never;

describe('stageGroups', () => {
  test('五个环节按顺序都显示，没有活动的环节也显示', () => {
    const groups = stageGroups({
      stages: [stage('DAILY', 2), stage('INITIATION', 1), stage('DELIVERY', 5)],
      activities: [],
    });
    expect(groups.map((g) => g.stage.stageCode)).toEqual(['INITIATION', 'DAILY', 'DELIVERY']);
  });
  test('组内活动按顺序', () => {
    const groups = stageGroups({
      stages: [stage('DAILY', 2)],
      activities: [
        act({ id: 'b', stageCode: 'DAILY', sortOrder: 2 }),
        act({ id: 'a', stageCode: 'DAILY', sortOrder: 1 }),
      ],
    });
    expect(groups[0]?.activities.map((a) => a.id)).toEqual(['a', 'b']);
  });
});

describe('projectProgressMeta', () => {
  test('进行中显示当前环节，否则显示结局', () => {
    expect(
      projectProgressMeta({ stageCode: 'DAILY', outcome: 'ONGOING', label: '日常管理' }).label,
    ).toBe('日常管理');
    const terminated = projectProgressMeta({
      stageCode: null,
      outcome: 'TERMINATED',
      label: '研发中止',
    });
    expect(terminated.label).toBe('研发中止');
    expect(terminated.tone).toBe('text-slate-500');
    expect(
      projectProgressMeta({ stageCode: null, outcome: 'DELIVERED', label: '已交付' }).tone,
    ).toBe('text-emerald-700');
  });
});

describe('canEditProject', () => {
  const project = { ownerId: 'owner' };
  test('项目管理能力、创建者、负责人成员可以改；普通成员不能', () => {
    expect(canEditProject(true, 'x', project, [])).toBe(true);
    expect(canEditProject(false, 'owner', project, [])).toBe(true);
    expect(canEditProject(false, 'u', project, [{ userId: 'u', role: 'OWNER' }])).toBe(true);
    expect(canEditProject(false, 'u', project, [{ userId: 'u', role: 'MEMBER' }] as never)).toBe(
      false,
    );
    expect(canEditProject(false, 'u', project, [])).toBe(false);
  });
});

describe('defaultNewActivityStage', () => {
  test('当前环节；项目已有结局时用第一个环节，都没有时用立项', () => {
    expect(defaultNewActivityStage({ stageCode: 'DAILY' }, [{ stageCode: 'INITIATION' }])).toBe(
      'DAILY',
    );
    expect(defaultNewActivityStage({ stageCode: null }, [{ stageCode: 'DAILY' }])).toBe('DAILY');
    expect(defaultNewActivityStage({ stageCode: null }, [])).toBe('INITIATION');
  });
});

describe('材料', () => {
  test('线上与线下说明分开计数；非数组按空处理', () => {
    expect(materialCounts([mat(true), mat(false), mat(false)])).toEqual({
      total: 3,
      online: 1,
      offline: 2,
    });
    expect(activityMaterials({ materials: null } as never)).toEqual([]);
    expect(hasAnyMaterials([act({}), act({ materials: null } as never)])).toBe(false);
    expect(hasAnyMaterials([act({}), act({ materials: [mat(true)] })])).toBe(true);
  });
});

describe('currentExecutionActions', () => {
  const scoring = { id: 'e', lifecycleStatus: 'SCORING' } as never;
  const done = { id: 'e', lifecycleStatus: 'COMPLETED' } as never;
  test('打分中只给能编排的人进度入口；已出分可看结果', () => {
    expect(currentExecutionActions(scoring, { scoreBlind: false, canOrchestrate: true })).toEqual({
      manage: true,
      viewResult: false,
    });
    expect(currentExecutionActions(scoring, { scoreBlind: false, canOrchestrate: false })).toEqual({
      manage: false,
      viewResult: false,
    });
    expect(currentExecutionActions(done, { scoreBlind: false, canOrchestrate: false })).toEqual({
      manage: false,
      viewResult: true,
    });
  });
  test('盲评角色和没有当前分支时都不显示', () => {
    expect(currentExecutionActions(done, { scoreBlind: true, canOrchestrate: true })).toEqual({
      manage: false,
      viewResult: false,
    });
    expect(currentExecutionActions(null, { scoreBlind: false, canOrchestrate: true })).toEqual({
      manage: false,
      viewResult: false,
    });
  });
});
