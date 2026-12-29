import { describe, expect, test } from 'bun:test';
import type { ProjectSetMetaTask } from '../../../api/project-tasks.ts';
import {
  metaTaskBody,
  metaTaskDraft,
  metaTaskProgress,
  metaTaskWay,
  notifyText,
  progressText,
} from '../progress-form.ts';

function meta(over: Partial<ProjectSetMetaTask> = {}): ProjectSetMetaTask {
  return {
    id: 'm1',
    taskId: 't1',
    templateCode: null,
    phase: null,
    sortOrder: 1,
    name: '提交材料',
    actor: 'PROJECT_MEMBER',
    provides: ['申报书'],
    cites: [],
    condition: null,
    completionMode: 'PROVIDED',
    notifyRoles: [],
    notifyAt: null,
    notifyMemberScope: 'ALL',
    notifyAdminIds: [],
    note: null,
    materialRole: null,
    isRequired: false,
    ...over,
  };
}

const row = (projectId: string, removed = false) => ({
  taskId: 't1',
  projectId,
  completedAt: null,
  completedBy: null,
  removedAt: removed ? '2026-12-29' : null,
  removedBy: null,
  removedReason: null,
});

describe('任务的进度与元任务', () => {
  test('进度带上完成数', () => {
    expect(progressText({ status: 'IN_PROGRESS', done: 10, total: 13 })).toBe('进行中 10/13');
    expect(progressText({ status: 'WAITING', done: 0, total: 0 })).toBe('未开始');
    expect(progressText(undefined)).toBe('—');
  });

  test('元任务怎么完成；按项目办的只数没有移出的项目', () => {
    expect(metaTaskWay(meta())).toBe('PROJECT');
    expect(metaTaskWay(meta({ actor: 'BIZ_ADMIN', completionMode: 'CONFIRMED' }))).toBe('TASK');
    expect(metaTaskWay(meta({ actor: 'BIZ_ADMIN', completionMode: 'SYSTEM' }))).toBe('REVIEW');
    const progress = [
      {
        id: 'g1',
        metaTaskId: 'm1',
        projectId: 'p1',
        completedAt: 'x',
        completedBy: null,
        note: null,
      },
      {
        id: 'g2',
        metaTaskId: 'm1',
        projectId: 'p3',
        completedAt: 'x',
        completedBy: null,
        note: null,
      },
    ];
    const r = metaTaskProgress(meta(), progress, [row('p1'), row('p2'), row('p3', true)]);
    expect(r.done.map((p) => p.projectId)).toEqual(['p1']);
    expect(r.total).toBe(2);
  });

  test('草稿与请求体：从模板复制只带编码、段与必要性；通知范围随对象', () => {
    const d = { ...metaTaskDraft(), templateCode: 'ROOM_PREP', phase: 'PREPARE' as const };
    expect(metaTaskBody(d, true)).toEqual({
      templateCode: 'ROOM_PREP',
      phase: 'PREPARE',
      isRequired: false,
    });
    const custom = metaTaskBody(
      {
        ...metaTaskDraft(meta()),
        notifyRoles: ['PROJECT_MEMBER'],
        notifyMemberScope: 'OWNER',
        provides: '申报书、承诺书',
      },
      false,
    );
    expect(custom).toMatchObject({
      name: '提交材料',
      provides: ['申报书', '承诺书'],
      notifyRoles: ['PROJECT_MEMBER'],
      notifyAt: 'DONE',
      notifyMemberScope: 'OWNER',
      notifyAdminIds: [],
    });
  });

  test('通知说明', () => {
    expect(notifyText(meta())).toBe('');
    expect(
      notifyText(
        meta({
          notifyRoles: ['BIZ_ADMIN', 'PROJECT_MEMBER'],
          notifyAt: 'START',
          notifyMemberScope: 'OWNER',
          notifyAdminIds: ['a', 'b'],
        }),
      ),
    ).toBe('可以办理时通知：指定的 2 位业务管理员、项目负责人');
  });
});
