import { describe, expect, test } from 'bun:test';
import type { Material } from '../src/materials/materials.ts';
import type { ProjectProgress } from '../src/research/stages.ts';
import {
  isTerminated,
  planTermination,
  planTerminationRevocation,
} from '../src/research/termination.ts';
import { planReviewConfirmation } from '../src/review/confirm.ts';
import type { ReviewExecution } from '../src/review/types.ts';
import { validConfirmation, type Confirmation } from '../src/tasks/confirmations.ts';

const exec = (over: Partial<ReviewExecution> = {}): ReviewExecution => ({
  id: 'e1',
  activityId: 'a1',
  parentExecutionId: null,
  depth: 1,
  sequenceNo: 1,
  lifecycleStatus: 'COMPLETED',
  outcome: 'PASSED',
  isRevoked: false,
  rubricSnapshot: { items: [] } as never,
  sopSnapshot: '',
  materialsSnapshot: [],
  createdBy: 'u1',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  ...over,
});

const material = (kind: string, id = `m-${kind}`): Material => ({
  id,
  projectId: 'p1',
  materialKindCode: kind,
  seriesId: id,
  versionNo: 2,
  title: `${kind} 一份`,
  form: 'LINK',
  url: 'https://docs.example/x',
  fileName: null,
  fileSize: null,
  mimeType: null,
  checksum: null,
  storagePath: null,
  note: null,
  uploadedBy: 'u1',
  uploadedAt: '2026-12-01T00:00:00Z',
});

const row = (over: Partial<Confirmation>): Confirmation => ({
  id: 'c1',
  kind: 'REVIEW_RESULT',
  targetType: 'REVIEW_ROUND',
  targetId: 'e1',
  projectId: 'p1',
  result: 'PASSED',
  basis: 'SCORE_RESULT',
  materials: [],
  note: null,
  supersedesId: null,
  registeredBy: 'u1',
  registeredAt: '2026-12-02T00:00:00Z',
  ...over,
});

const SIGNED = new Set(['SIGNED_SHEET']);
const plan = (over: Partial<Parameters<typeof planReviewConfirmation>[0]> = {}) =>
  planReviewConfirmation({
    execution: exec(),
    rule: { confirmBasis: 'SCORE_RESULT' },
    projectId: 'p1',
    existing: [],
    materials: [],
    signedKindCodes: SIGNED,
    ...over,
  });

describe('review confirmation', () => {
  test('confirms what the round scored, by the rule’s basis', () => {
    expect(plan()).toMatchObject({
      kind: 'REVIEW_RESULT',
      targetId: 'e1',
      result: 'PASSED',
      basis: 'SCORE_RESULT',
      supersedesId: null,
    });
    expect(plan({ execution: exec({ outcome: 'FAILED' }) }).result).toBe('FAILED');
  });

  test('a signed-material basis needs a signed material of the project', () => {
    const rule = { confirmBasis: 'SIGNED_MATERIAL' as const };
    expect(() => plan({ rule })).toThrow('签字材料');
    expect(() => plan({ rule, materials: [material('APPLICATION')] })).toThrow('签字材料');
    const ok = plan({ rule, materials: [material('SIGNED_SHEET')], note: ' 签字齐全 ' });
    expect(ok.basis).toBe('SIGNED_MATERIAL');
    expect(ok.note).toBe('签字齐全');
    expect(ok.materials).toEqual([
      {
        id: 'm-SIGNED_SHEET',
        title: 'SIGNED_SHEET 一份',
        materialKindCode: 'SIGNED_SHEET',
        versionNo: 2,
      },
    ]);
  });

  test('only a scored, not voided round is confirmed', () => {
    expect(() =>
      plan({ execution: exec({ lifecycleStatus: 'SCORING', outcome: null }) }),
    ).toThrow();
    expect(() => plan({ execution: exec({ isRevoked: true }) })).toThrow();
  });

  test('a second registration corrects the valid one and must name it', () => {
    const first = row({});
    expect(() => plan({ existing: [first] })).toThrow('更正');
    expect(plan({ existing: [first], supersedesId: 'c1' }).supersedesId).toBe('c1');
    const second = row({ id: 'c2', supersedesId: 'c1' });
    expect(validConfirmation([first, second])?.id).toBe('c2');
    expect(() => plan({ existing: [first, second], supersedesId: 'c1' })).toThrow('刷新');
    expect(() => plan({ supersedesId: 'c9' })).toThrow('没有可以更正');
  });
});

const ongoing = (stageCode: ProjectProgress['stageCode']): ProjectProgress => ({
  stageCode,
  outcome: 'ONGOING',
  label: '进行中',
});
const term = (over: Partial<Parameters<typeof planTermination>[0]> = {}) =>
  planTermination({
    projectId: 'p1',
    progress: ongoing('DAILY'),
    existing: [],
    hasScoring: false,
    reason: '方向调整',
    materials: [],
    ...over,
  });

describe('research termination', () => {
  test('registered after initiation and before delivery, with a reason', () => {
    for (const stage of ['DAILY', 'INITIAL_ACCEPTANCE', 'FINAL_ACCEPTANCE'] as const) {
      expect(term({ progress: ongoing(stage) })).toMatchObject({
        kind: 'RESEARCH_TERMINATION',
        targetType: 'PROJECT',
        result: 'TERMINATED',
        note: '方向调整',
      });
    }
    expect(() => term({ progress: ongoing('INITIATION') })).toThrow('立项之后');
    expect(() => term({ progress: ongoing('DELIVERY') })).toThrow('交付之前');
    expect(() =>
      term({ progress: { stageCode: null, outcome: 'DELIVERED', label: '已交付' } }),
    ).toThrow('已交付');
    expect(() => term({ reason: '  ' })).toThrow('中止原因');
  });

  test('waits while a round is being scored', () => {
    expect(() => term({ hasScoring: true })).toThrow('打分');
  });

  test('revocation corrects the registration; a revoked one can be registered again', () => {
    const t1 = row({
      id: 't1',
      kind: 'RESEARCH_TERMINATION',
      targetType: 'PROJECT',
      targetId: 'p1',
      result: 'TERMINATED',
    });
    expect(isTerminated([t1])).toBe(true);
    expect(() => term({ existing: [t1] })).toThrow('已登记');
    expect(() =>
      planTerminationRevocation({ projectId: 'p1', existing: [], reason: '错了' }),
    ).toThrow();
    const revocation = planTerminationRevocation({
      projectId: 'p1',
      existing: [t1],
      reason: '错了',
    });
    expect(revocation).toMatchObject({ result: 'REVOKED', supersedesId: 't1', note: '错了' });
    expect(() =>
      planTerminationRevocation({ projectId: 'p1', existing: [t1], reason: '' }),
    ).toThrow('撤销原因');
    const r1 = row({ ...t1, id: 'r1', result: 'REVOKED', supersedesId: 't1' });
    expect(isTerminated([t1, r1])).toBe(false);
    expect(term({ existing: [t1, r1] }).supersedesId).toBe('r1');
  });
});
