import { describe, expect, test } from 'bun:test';
import {
  checkDashboardAnalysisRefs,
  dashboardAnalysisScopeKey,
} from '../src/activities/review/dashboard-analysis.ts';

describe('dashboard analysis rules', () => {
  test('one key per scope: the same filters share history, case of the stage code ignored', () => {
    expect(dashboardAnalysisScopeKey({ type: 'OVERVIEW' })).toBe('OVERVIEW:-:-:-');
    expect(dashboardAnalysisScopeKey({ type: 'OVERVIEW', stageCode: 'design' })).toBe(
      dashboardAnalysisScopeKey({ type: 'OVERVIEW', stageCode: 'DESIGN', batchId: null }),
    );
    expect(dashboardAnalysisScopeKey({ type: 'OVERVIEW', batchId: 'b1', reviewId: 'r1' })).toBe(
      'OVERVIEW:b1:-:r1',
    );
    expect(dashboardAnalysisScopeKey({ type: 'PROJECT', projectId: 'p1' })).toBe('PROJECT:p1');
  });

  test('every finding and watch item must cite codes inside the scope', () => {
    const point = (refs: string[]) => ({ title: 't', detail: 'd', refs });
    expect(
      checkDashboardAnalysisRefs(
        { summary: 's', findings: [point(['PRJ-1'])], watchItems: [point(['RV-1', 'PRJ-1'])] },
        ['PRJ-1', 'RV-1'],
      ),
    ).toEqual([]);
    const errors = checkDashboardAnalysisRefs(
      { summary: 's', findings: [point([]), point(['PRJ-9'])], watchItems: [point(['X'])] },
      ['PRJ-1'],
    );
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain('问题或风险第 1 条没有写明出处');
    expect(errors[1]).toContain('PRJ-9');
    expect(errors[2]).toContain('建议关注第 1 条');
  });
});
