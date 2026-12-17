import { describe, expect, test } from 'bun:test';
import type { ProjectActivity } from '../../../../api/projects.ts';
import { PROJECT_PROGRESS_NOT_STARTED } from '../../../../lib/labels.ts';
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

const stage = (stageCode: string, sortOrder: number, isActive = true) =>
  ({ stageCode, sortOrder, isActive, name: stageCode }) as never;
const act = (p: Partial<ProjectActivity>) =>
  ({ id: 'a', stageCode: 'S1', sortOrder: 0, materials: [], ...p }) as ProjectActivity;
const mat = (isOnline: boolean) => ({ id: 'm', title: 't', isOnline }) as never;

describe('stageGroups', () => {
  test('按阶段顺序；停用阶段只在是当前阶段或挂了活动时显示', () => {
    const groups = stageGroups({
      stages: [stage('S3', 3), stage('S1', 1), stage('OFF', 2, false), stage('CUR', 4, false)],
      activities: [],
      project: { currentStageCode: 'CUR' },
    });
    expect(groups.map((g) => g.stage.stageCode)).toEqual(['S1', 'S3', 'CUR']);
  });
  test('停用但挂了活动的阶段仍显示，组内活动按顺序', () => {
    const groups = stageGroups({
      stages: [stage('OFF', 1, false)],
      activities: [
        act({ id: 'b', stageCode: 'OFF', sortOrder: 2 }),
        act({ id: 'a', stageCode: 'OFF', sortOrder: 1 }),
      ],
      project: { currentStageCode: null },
    });
    expect(groups[0]?.activities.map((a) => a.id)).toEqual(['a', 'b']);
  });
});

describe('projectProgressMeta', () => {
  test('有阶段通过时显示进度，否则未开始', () => {
    expect(projectProgressMeta({ stageCode: 'S2', label: '已过方案评审' } as never).label).toBe(
      '已过方案评审',
    );
    expect(projectProgressMeta(null as never).label).toBe(PROJECT_PROGRESS_NOT_STARTED);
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
  test('当前阶段，其次第一个阶段，最后立项阶段', () => {
    expect(defaultNewActivityStage({ currentStageCode: 'S2' }, [{ stageCode: 'S1' }])).toBe('S2');
    expect(defaultNewActivityStage({ currentStageCode: null }, [{ stageCode: 'S1' }])).toBe('S1');
    expect(defaultNewActivityStage({ currentStageCode: null }, [])).toBe('INITIATION');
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
