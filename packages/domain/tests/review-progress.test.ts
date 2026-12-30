import { describe, expect, test } from 'bun:test';
import {
  deriveReviewProgress,
  isReviewDerivedMeta,
  type MetaTask,
  type ReviewTaskFacts,
  type Task,
} from '../src/index.ts';

const task: Task = {
  id: 'T',
  projectSetId: 'S',
  templateCode: 'INIT_REVIEW',
  parentId: 'ST',
  name: '立项评审',
  taskKind: 'REVIEW',
  checkKind: null,
  sortOrder: 1,
  isRequired: false,
  confirmOptions: [],
  exitTaskIds: [],
  predecessorIds: [],
  reviewModelId: 'RM',
  rubricId: 'R',
  startedAt: null,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '',
};

const meta = (code: string, actor: MetaTask['actor'] = 'BIZ_ADMIN'): MetaTask => ({
  id: `m-${code}`,
  taskId: 'T',
  templateCode: code,
  phase: 'PREPARE',
  sortOrder: 1,
  name: code,
  actor,
  provides: [],
  cites: [],
  condition: null,
  completionMode: 'SYSTEM',
  notifyRoles: [],
  notifyAt: null,
  notifyMemberScope: 'ALL',
  notifyAdminIds: [],
  note: null,
  materialRole: null,
  isRequired: false,
});

const metas = [
  meta('SELECT_REVIEW_MODEL'),
  meta('SELECT_EXPERTS'),
  meta('CONFIRM_RUBRIC'),
  meta('ENTER_OBJECTIVE_DATA'),
  meta('EXPERT_SCORING', 'EXPERT'),
  meta('SCORE_SUMMARY', 'SYSTEM'),
  meta('RECORD_REVIEW_RESULT'),
  meta('ROOM_PREP'),
];

const facts = (over: Partial<ReviewTaskFacts> = {}): ReviewTaskFacts => ({
  taskId: 'T',
  reviewId: 'RV',
  expertsAssignedAt: null,
  rubricConfirmedAt: null,
  openedAt: null,
  items: [
    { projectId: 'P1', scoringDoneAt: null, scoredAt: null, confirmedAt: null },
    { projectId: 'P2', scoringDoneAt: null, scoredAt: null, confirmedAt: null },
  ],
  ...over,
});

const codes = (rows: ReturnType<typeof deriveReviewProgress>) =>
  rows.map((r) => `${r.metaTaskId.slice(2)}${r.projectId ? `@${r.projectId}` : ''}`).sort();

describe('meta tasks derived from the review', () => {
  test('only the review facts complete them, and only in review tasks', () => {
    expect(isReviewDerivedMeta(task, meta('SELECT_EXPERTS'))).toBe(true);
    expect(isReviewDerivedMeta(task, meta('ROOM_PREP'))).toBe(false);
    expect(isReviewDerivedMeta({ taskKind: 'CHECK' }, meta('SELECT_EXPERTS'))).toBe(false);
    const none = deriveReviewProgress({
      task,
      metaTasks: metas,
      facts: facts(),
      activeProjectIds: ['P1', 'P2'],
    });
    expect(codes(none)).toEqual(['SELECT_REVIEW_MODEL']);
    expect(none.every((r) => r.derived)).toBe(true);
  });

  test('scoring is per project; the summary waits for every project still in the task', () => {
    const f = facts({
      expertsAssignedAt: '2026-12-02T00:00:00Z',
      rubricConfirmedAt: '2026-12-03T00:00:00Z',
      openedAt: '2026-12-04T00:00:00Z',
      items: [
        {
          projectId: 'P1',
          scoringDoneAt: '2026-12-05T00:00:00Z',
          scoredAt: '2026-12-06T00:00:00Z',
          confirmedAt: null,
        },
        { projectId: 'P2', scoringDoneAt: null, scoredAt: null, confirmedAt: null },
      ],
    });
    const both = deriveReviewProgress({
      task,
      metaTasks: metas,
      facts: f,
      activeProjectIds: ['P1', 'P2'],
    });
    expect(codes(both)).toEqual([
      'CONFIRM_RUBRIC',
      'ENTER_OBJECTIVE_DATA',
      'EXPERT_SCORING@P1',
      'SELECT_EXPERTS',
      'SELECT_REVIEW_MODEL',
    ]);
    // 项目二移出任务后，出分与意见汇总只看项目一
    const one = deriveReviewProgress({
      task,
      metaTasks: metas,
      facts: f,
      activeProjectIds: ['P1'],
    });
    expect(codes(one)).toContain('SCORE_SUMMARY');
    expect(one.find((r) => r.metaTaskId === 'm-SCORE_SUMMARY')?.completedAt).toBe(
      '2026-12-06T00:00:00Z',
    );
  });

  test('recording the review result is per project, done when the round is confirmed', () => {
    const rows = deriveReviewProgress({
      task,
      metaTasks: metas,
      facts: facts({
        items: [
          {
            projectId: 'P1',
            scoringDoneAt: '2026-12-05T00:00:00Z',
            scoredAt: '2026-12-06T00:00:00Z',
            confirmedAt: '2026-12-07T00:00:00Z',
          },
          {
            projectId: 'P2',
            scoringDoneAt: '2026-12-05T00:00:00Z',
            scoredAt: '2026-12-06T00:00:00Z',
            confirmedAt: null,
          },
        ],
      }),
      activeProjectIds: ['P1', 'P2'],
    });
    const recorded = rows.filter((r) => r.metaTaskId === 'm-RECORD_REVIEW_RESULT');
    expect(recorded.map((r) => [r.projectId, r.completedAt])).toEqual([
      ['P1', '2026-12-07T00:00:00Z'],
    ]);
    expect(isReviewDerivedMeta(task, meta('REVIEW_SIGNOFF'))).toBe(false);
  });
});
