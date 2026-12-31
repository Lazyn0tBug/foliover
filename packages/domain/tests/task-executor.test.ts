import { describe, expect, test } from 'bun:test';
import { createTaskExecutorRegistry } from '../src/tasks/executor.ts';

describe('TaskExecutorRegistry', () => {
  test('looks up executors by TaskKind and returns undefined for container kinds', () => {
    const calls: string[] = [];
    const reg = createTaskExecutorRegistry([
      {
        kind: 'REVIEW',
        async onProjectRemoved(_tx, task, projectId) {
          calls.push(`review:remove:${task.id}:${projectId}`);
        },
      },
      { kind: 'CHECK' },
      { kind: 'AFFAIR' },
    ]);

    expect(reg.get('MANAGEMENT')).toBeUndefined();
    expect(reg.get('STAGE')).toBeUndefined();
    expect(reg.get('REVIEW')?.kind).toBe('REVIEW');
    expect(reg.get('CHECK')?.kind).toBe('CHECK');
    expect(reg.get('AFFAIR')?.kind).toBe('AFFAIR');
    expect(reg.all()).toHaveLength(3);
  });
});
