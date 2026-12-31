import { describe, expect, test } from 'bun:test';
import type { UserRecord } from '../../domain/src/common/types.ts';
import type { UseCaseContext } from '../src/context.ts';
import { exportMcpTools, invokeCapability } from '../src/capability-registry.ts';

const baseUser: UserRecord = {
  id: 'u1',
  username: 'pmo',
  displayName: '业务管理员',
  empNo: null,
  deptCode: 'RD',
  industryCode: 'FIN',
  jobGrade: null,
  accountKind: 'PERSON',
  isLeader: false,
  isBizAdmin: true,
  isExpert: false,
  status: 'ACTIVE',
  mustChangePwd: false,
  failedLoginAttempts: 0,
  lockedUntil: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sysAdmin: UserRecord = {
  ...baseUser,
  id: 'sys1',
  username: 'sysadmin',
  accountKind: 'ADMIN',
  isBizAdmin: false,
};

describe('capability-registry MCP tool exporter & invoker', () => {
  test('exportMcpTools outputs valid JSON Schema tool definitions filtered by score-blind rules', () => {
    const allTools = exportMcpTools({ actor: baseUser });
    expect(allTools.map((t) => t.name)).toContain('foliover_workspace_summary');
    expect(allTools.map((t) => t.name)).toContain('foliover_task_context');
    expect(allTools.map((t) => t.name)).toContain('foliover_project_overview');
    expect(allTools.map((t) => t.name)).toContain('foliover_search_quick');

    const taskTool = allTools.find((t) => t.name === 'foliover_task_context')!;
    expect(taskTool.annotations.readOnlyHint).toBe(true);
    expect(taskTool.annotations.scoreBlindSafe).toBe(false);
    expect(taskTool.inputSchema).toMatchObject({
      type: 'object',
      required: ['taskId'],
    });

    const sysTools = exportMcpTools({ actor: sysAdmin });
    expect(sysTools.every((t) => t.annotations.scoreBlindSafe)).toBe(true);
    expect(sysTools.map((t) => t.name)).not.toContain('foliover_task_context');
    expect(sysTools.map((t) => t.name)).not.toContain('foliover_project_overview');
  });

  test('invokeCapability enforces NOT_FOUND, score-blind FORBIDDEN, and Zod VALIDATION_ERROR', async () => {
    const fakeCtx = { actor: sysAdmin } as unknown as UseCaseContext;

    await expect(invokeCapability(fakeCtx, 'no.such.cap', {})).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    await expect(
      invokeCapability(fakeCtx, 'project.overview', { projectId: 'p1' }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN_ROLE',
    });

    const bizCtx = { actor: baseUser } as unknown as UseCaseContext;
    await expect(invokeCapability(bizCtx, 'task.context', { taskId: '' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});
