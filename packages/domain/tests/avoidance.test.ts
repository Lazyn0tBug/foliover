import { describe, expect, test } from 'bun:test';
import {
  ALL_AVOIDANCE_REASONS,
  describeAvoidance,
  evaluateAvoidance,
  type AvoidanceContext,
} from '../src/index.ts';

const project = { deptCode: 'DEPT_RD', industryCode: 'IND_MFG', ownerId: 'owner' };
const ctx = (memberIds: string[] = []): AvoidanceContext => ({
  projectMemberIds: new Set(memberIds),
});
const person = (patch: Partial<{ id: string; deptCode: string; industryCode: string }> = {}) => ({
  id: 'p1',
  deptCode: 'DEPT_QA',
  industryCode: 'IND_FIN',
  ...patch,
});

describe('avoidance rules', () => {
  test('a person with nothing in common with the project is not avoided', () => {
    expect(evaluateAvoidance(person(), project, ctx())).toEqual([]);
  });

  test('each rule fires on its own', () => {
    expect(evaluateAvoidance(person({ industryCode: 'IND_MFG' }), project, ctx())).toEqual([
      'SAME_INDUSTRY',
    ]);
    expect(evaluateAvoidance(person({ deptCode: 'DEPT_RD' }), project, ctx())).toEqual([
      'SAME_DEPT',
    ]);
    expect(evaluateAvoidance(person(), project, ctx(['p1']))).toEqual(['PROJECT_MEMBER']);
    expect(evaluateAvoidance(person({ id: 'owner' }), project, ctx())).toEqual(['PROJECT_MEMBER']);
  });

  test('all hits are reported in rule order', () => {
    const hits = evaluateAvoidance(
      person({ industryCode: 'IND_MFG', deptCode: 'DEPT_RD' }),
      project,
      ctx(['p1']),
    );
    expect(hits).toEqual([...ALL_AVOIDANCE_REASONS]);
    expect(describeAvoidance(hits)).toBe('同行业、同部门、项目成员');
  });

  test('a task type can choose a subset of rules', () => {
    expect(
      evaluateAvoidance(person({ deptCode: 'DEPT_RD' }), project, ctx(), ['SAME_INDUSTRY']),
    ).toEqual([]);
  });
});
