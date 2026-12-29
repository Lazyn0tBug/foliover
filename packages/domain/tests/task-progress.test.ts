import { describe, expect, test } from 'bun:test';
import {
  assertCanCompleteMetaTask,
  assertCanCompleteTaskItem,
  assertCanRemoveProject,
  assertCanUndoMetaTask,
  assertCanUndoTaskItem,
  assertMetaTaskDeletable,
  buildTaskBoard,
  normalizeMetaTaskEdit,
  planMetaTask,
  shouldClearStart,
  tasksToJoin,
  type MetaTask,
  type MetaTaskProgress,
  type MetaTaskTemplate,
  type Task,
  type TaskItem,
} from '../src/index.ts';

function task(id: string, over: Partial<Task> = {}): Task {
  return {
    id,
    projectSetId: 'S',
    templateCode: id,
    parentId: 'M',
    name: id,
    taskKind: 'GENERAL',
    checkKind: null,
    sortOrder: 1,
    isRequired: false,
    confirmOptions: [],
    exitTaskIds: [],
    predecessorIds: [],
    reviewModelId: null,
    rubricId: null,
    startedAt: null,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
}

function meta(id: string, taskId: string, over: Partial<MetaTask> = {}): MetaTask {
  return {
    id,
    taskId,
    templateCode: null,
    phase: null,
    sortOrder: 1,
    name: id,
    actor: 'BIZ_ADMIN',
    provides: [],
    cites: [],
    condition: null,
    completionMode: 'CONFIRMED',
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

const row = (taskId: string, projectId: string, over: Partial<TaskItem> = {}): TaskItem => ({
  taskId,
  projectId,
  completedAt: null,
  completedBy: null,
  removedAt: null,
  removedBy: null,
  removedReason: null,
  ...over,
});

const done = (metaTaskId: string, projectId: string | null): MetaTaskProgress => ({
  id: `${metaTaskId}:${projectId ?? ''}`,
  metaTaskId,
  projectId,
  completedAt: '2026-12-29T00:00:00.000Z',
  completedBy: 'u',
  note: null,
});

/** 测试里直接改动的输入 */
interface Board {
  tasks: Task[];
  metaTasks: MetaTask[];
  taskItems: TaskItem[];
  progress: MetaTaskProgress[];
  projectIds: string[];
}

/** 研发管理 M 之下：立项 STAGE 的结束点是评审 B；准备 A 是 B 的前置任务；两个项目 */
function fixture(): Board {
  return {
    tasks: [
      task('M', { parentId: null, taskKind: 'MANAGEMENT' }),
      task('STAGE', { taskKind: 'STAGE', exitTaskIds: ['B'] }),
      task('A', { parentId: 'STAGE' }),
      task('B', { parentId: 'STAGE', taskKind: 'REVIEW', predecessorIds: ['A'] }),
    ],
    metaTasks: [
      meta('a1', 'A'),
      meta('a2', 'A', {
        actor: 'PROJECT_MEMBER',
        completionMode: 'PROVIDED',
        provides: ['申报书'],
      }),
      meta('b1', 'B', { phase: 'PREPARE' }),
      meta('b2', 'B', { phase: 'EXECUTE', actor: 'EXPERT', completionMode: 'SYSTEM' }),
    ],
    taskItems: [row('A', 'p1'), row('A', 'p2'), row('B', 'p1'), row('B', 'p2')],
    progress: [],
    projectIds: ['p1', 'p2'],
  };
}

const startA = (input: Board): Board => ({
  ...input,
  tasks: input.tasks.map((t) => (t.id === 'A' ? { ...t, startedAt: '2026-12-29' } : t)),
  progress: [...input.progress, done('a1', null)],
});

const keys = (input: Board) =>
  buildTaskBoard(input)
    .doable()
    .map((d) => `${d.metaTask.id}:${d.projectId ?? ''}`)
    .sort();

describe('任务按项目拆分的状态', () => {
  test('一开始：没有前置任务的可开始，有前置任务的未开始；环节与研发管理由下级推出', () => {
    const b = buildTaskBoard(fixture());
    expect(b.summary('A')).toEqual({ status: 'READY', done: 0, total: 2 });
    expect(b.summary('B')).toEqual({ status: 'WAITING', done: 0, total: 2 });
    expect(b.projectStatus('B', 'p1')).toBe('WAITING');
    // 环节的下级有可开始的，环节也可开始
    expect(b.summary('STAGE').status).toBe('READY');
    expect(b.summary('M').status).toBe('READY');
    // 任务都没开始，待办为空：开始任务由业务管理员在任务树上决定；专家与系统的不由人办
    expect(keys(fixture())).toEqual([]);
  });

  test('任务开始后，项目人员的元任务按项目出现在待办里', () => {
    const input = startA(fixture());
    expect(buildTaskBoard(input).summary('A').status).toBe('IN_PROGRESS');
    // 评审还没开始，它的元任务不进待办（可以在任务树上办理来开始它）
    expect(keys(input)).toEqual(['a2:p1', 'a2:p2']);
    const extra = { ...input, metaTasks: [...input.metaTasks, meta('a3', 'A')] };
    expect(keys(extra)).toEqual(['a2:p1', 'a2:p2', 'a3:']);
  });

  test('前置任务按同一个项目判断：项目一完成了准备，它的评审就能开始，不等项目二', () => {
    const input = startA(fixture());
    input.taskItems[0] = row('A', 'p1', { completedAt: '2026-12-29' });
    const b = buildTaskBoard(input);
    expect(b.summary('A')).toEqual({ status: 'IN_PROGRESS', done: 1, total: 2 });
    // 环节还没到结束点，但下级已在进行
    expect(b.summary('STAGE').status).toBe('IN_PROGRESS');
    expect(b.projectStatus('STAGE', 'p1')).toBe('IN_PROGRESS');
    expect(b.projectStatus('B', 'p1')).toBe('READY');
    expect(b.projectStatus('B', 'p2')).toBe('WAITING');
    expect(() => assertCanCompleteTaskItem(input, input.tasks[3]!, 'p1')).not.toThrow();
    expect(() => assertCanCompleteTaskItem(input, input.tasks[3]!, 'p2')).toThrow(
      '本项目的前置任务「A」还没有完成',
    );
  });

  test('移出的项目不计入完成数；后续任务在这个项目上停在未开始', () => {
    const input = startA(fixture());
    input.taskItems[0] = row('A', 'p1', { completedAt: '2026-12-29' });
    input.taskItems[1] = row('A', 'p2', {
      removedAt: '2026-12-29',
      removedReason: '形式审查未通过',
    });
    const b = buildTaskBoard(input);
    expect(b.summary('A')).toEqual({ status: 'DONE', done: 1, total: 1 });
    expect(b.projectStatus('A', 'p2')).toBe('REMOVED');
    expect(b.projectStatus('B', 'p2')).toBe('WAITING');
    // 已经完成的任务不再加入新项目
    expect(tasksToJoin(input).map((t) => t.id)).toEqual(['B']);
  });

  test('全部项目完成：任务、环节（看结束点）、研发管理依次完成', () => {
    const input = startA(fixture());
    input.tasks = input.tasks.map((t) => (t.id === 'B' ? { ...t, startedAt: '2026-12-29' } : t));
    input.taskItems = input.taskItems.map((r) => ({ ...r, completedAt: '2026-12-29' }));
    const b = buildTaskBoard(input);
    expect(b.summary('B')).toEqual({ status: 'DONE', done: 2, total: 2 });
    expect(b.summary('STAGE')).toEqual({ status: 'DONE', done: 2, total: 2 });
    expect(b.summary('M').status).toBe('DONE');
    expect(keys(input)).toEqual([]);
  });
});

describe('元任务与任务项的完成、撤回', () => {
  test('完成元任务的检查', () => {
    const input = fixture();
    const [A, B] = [input.tasks[2]!, input.tasks[3]!];
    const [a1, a2, b1, b2] = input.metaTasks as [MetaTask, MetaTask, MetaTask, MetaTask];
    expect(() => assertCanCompleteMetaTask(input, A, a1, null, null)).not.toThrow();
    expect(() => assertCanCompleteMetaTask(input, B, b1, null, null)).toThrow(
      '前置任务「A」还没有开始',
    );
    expect(() => assertCanCompleteMetaTask(input, B, b2, 'p1', null)).toThrow('评审中完成');
    expect(() => assertCanCompleteMetaTask(input, A, a2, 'p1', '已上传')).toThrow(
      '要等任务开始后办理',
    );
    const started = startA(input);
    const A2 = started.tasks[2]!;
    expect(() => assertCanCompleteMetaTask(started, A2, a2, 'p1', null)).toThrow(
      '请填写提供的资料说明',
    );
    expect(() => assertCanCompleteMetaTask(started, A2, a2, null, '已上传')).toThrow('请选择项目');
    expect(() => assertCanCompleteMetaTask(started, A2, a2, 'p1', '已上传')).not.toThrow();
    expect(() => assertCanCompleteMetaTask(started, A2, a1, null, null)).toThrow('已经完成');
  });

  test('撤回：本项目已标记完成的，先撤回完成；后续任务在本项目有进展的，不能撤回', () => {
    const input = startA(fixture());
    input.progress.push(done('a2', 'p1'));
    input.taskItems[0] = row('A', 'p1', { completedAt: '2026-12-29' });
    const [A, B] = [input.tasks[2]!, input.tasks[3]!];
    const a2 = input.metaTasks[1]!;
    expect(() => assertCanUndoMetaTask(input, A, a2, 'p1')).toThrow('请先撤回完成');
    expect(() => assertCanUndoTaskItem(input, A, 'p1')).not.toThrow();
    input.taskItems[2] = row('B', 'p1', { completedAt: '2026-12-29' });
    expect(() => assertCanUndoTaskItem(input, A, 'p1')).toThrow('后续任务「B」在本项目已经开始');
    expect(() => assertCanRemoveProject(input, B, 'p1')).toThrow('已经完成，不能移出');
  });

  test('撤回后没有任何记录、后续任务也没开始的，任务回到未开始', () => {
    const input = fixture();
    const A = { ...input.tasks[2]!, startedAt: '2026-12-29' };
    input.tasks[2] = A;
    expect(shouldClearStart(input, A)).toBe(true);
    input.tasks[3] = { ...input.tasks[3]!, startedAt: '2026-12-29' };
    expect(shouldClearStart(input, A)).toBe(false);
  });
});

describe('元任务的调整', () => {
  const template: MetaTaskTemplate = {
    code: 'ROOM_PREP',
    name: '会议室准备',
    actor: 'BIZ_ADMIN',
    provides: [],
    cites: [],
    condition: 'FORMAL_MEETING',
    completionMode: 'CONFIRMED',
    notifyRoles: ['PROJECT_MEMBER'],
    notifyAt: 'DONE',
    note: null,
    materialRole: null,
    sortOrder: 5,
    isActive: true,
    createdAt: '',
    updatedAt: '',
  };
  let n = 0;
  const newId = () => `new${++n}`;

  test('从模板复制或临时写一项；评审的元任务须分段；研发管理与环节没有元任务', () => {
    const input = fixture();
    const B = input.tasks[3]!;
    const copied = planMetaTask(
      B,
      input.metaTasks,
      { templateCode: 'room_prep', phase: 'PREPARE' },
      [template],
      newId,
    );
    expect(copied).toMatchObject({
      templateCode: 'ROOM_PREP',
      name: '会议室准备',
      phase: 'PREPARE',
      sortOrder: 2,
      notifyRoles: ['PROJECT_MEMBER'],
      notifyMemberScope: 'ALL',
      isRequired: false,
    });
    expect(() => planMetaTask(B, input.metaTasks, { name: '补充材料' }, [], newId)).toThrow(
      '须选择准备、实施或确认',
    );
    const custom = planMetaTask(
      input.tasks[2]!,
      input.metaTasks,
      {
        name: '补充说明',
        actor: 'PROJECT_MEMBER',
        notifyRoles: ['BIZ_ADMIN'],
        notifyAdminIds: ['x', 'x'],
      },
      [],
      newId,
    );
    expect(custom).toMatchObject({ phase: null, notifyAt: 'DONE', notifyAdminIds: ['x'] });
    expect(() => planMetaTask(input.tasks[1]!, [], { name: 'x' }, [], newId)).toThrow(
      '研发管理与环节没有元任务',
    );
  });

  test('有完成记录的不能再改，必要性随时可改；必要的或有记录的不能删除', () => {
    const input = fixture();
    const A = input.tasks[2]!;
    const a1 = { ...input.metaTasks[0]!, isRequired: true };
    const progress = [done('a1', null)];
    expect(() => normalizeMetaTaskEdit(A, a1, { name: '新名称' }, progress)).toThrow('不能再改');
    expect(normalizeMetaTaskEdit(A, a1, { isRequired: false }, progress)).toEqual({
      isRequired: false,
    });
    expect(
      normalizeMetaTaskEdit(
        A,
        a1,
        { name: '新名称', notifyRoles: ['PROJECT_MEMBER'], notifyMemberScope: 'OWNER' },
        [],
      ),
    ).toEqual({
      name: '新名称',
      notifyRoles: ['PROJECT_MEMBER'],
      notifyAt: 'DONE',
      notifyMemberScope: 'OWNER',
    });
    expect(() => assertMetaTaskDeletable(a1, [])).toThrow('请先把「a1」改为不必要');
    expect(() => assertMetaTaskDeletable({ ...a1, isRequired: false }, progress)).toThrow(
      '不能删除',
    );
    expect(() => assertMetaTaskDeletable({ ...a1, isRequired: false }, [])).not.toThrow();
  });
});
