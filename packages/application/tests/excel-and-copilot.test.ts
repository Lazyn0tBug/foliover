import { describe, expect, test } from 'bun:test';
import type { UseCaseContext } from '../src/context.ts';
import { runRubricCopilot, type RubricCopilotRequest } from '../src/review-rubric-import.ts';
import { assertXlsxUpload } from '../src/uploads.ts';
import { importUsers, importUsersFromExcel } from '../src/users.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';
import type { ImportUserRow } from '../../domain/src/ports/services.ts';
import { fakeUseCaseContext, fakeUser } from './support/fake-context.ts';

// Excel 导入与 AI 调整的用例只经平台服务端口解析文件、调用 AI；这里用假的端口验证编排逻辑。

const xlsx = (name: string) => ({ name, content: new Uint8Array([1, 2, 3]) });

function ctxWith(services: Record<string, unknown>): UseCaseContext {
  return {
    repos: {} as UseCaseContext['repos'],
    services: services as unknown as UseCaseContext['services'],
    actor: { id: 'admin-1', platformRole: 'SYS_ADMIN' } as UseCaseContext['actor'],
    traceId: 't-1',
    clientIp: null,
    log: { info: () => {}, warn: () => {}, error: () => {} },
  };
}

async function domainError(p: Promise<unknown>): Promise<DomainError> {
  const err = await p.catch((e: unknown) => e);
  expect(err).toBeInstanceOf(DomainError);
  return err as DomainError;
}

describe('assertXlsxUpload', () => {
  const messages = { missing: '缺文件', wrongType: '类型不对' };

  test('accepts .xlsx regardless of letter case', () => {
    const file = xlsx('评分表.XLSX');
    expect(assertXlsxUpload(file, messages)).toBe(file);
  });

  test('reports a missing file and a wrong type with the given messages', () => {
    expect(() => assertXlsxUpload(null, messages)).toThrow('缺文件');
    expect(() => assertXlsxUpload(xlsx('表.xls'), messages)).toThrow('类型不对');
  });
});

describe('importUsers 的口令哈希', () => {
  const row = (rowNo: number, username: string, initPassword: string): ImportUserRow => ({
    rowNo,
    username,
    displayName: username,
    deptCode: 'DEPT_RD',
    industryCode: 'IND_MFG',
    platformRole: 'USER',
    isExpert: false,
    initPassword,
  });

  test('同一次导入里相同的初始口令只算一次哈希，失败的行不算', async () => {
    const created: Array<{ username: string; passwordHash: string }> = [];
    const { ctx, recorded } = fakeUseCaseContext({
      actor: fakeUser({ id: 'admin-1', platformRole: 'SYS_ADMIN' }),
      repos: {
        users: {
          findUserIdByUsername: async (username: string) =>
            username === 'taken' ? 'existing-id' : undefined,
          createUser: async (input) => {
            created.push({ username: input.username, passwordHash: input.passwordHash });
          },
        },
      },
    });
    const hashed: string[] = [];
    const ctxWithHash: UseCaseContext = {
      ...ctx,
      services: {
        hashPassword: async (plain: string) => {
          hashed.push(plain);
          return `hash#${hashed.length}`;
        },
      } as unknown as UseCaseContext['services'],
    };

    const result = await importUsers(ctxWithHash, {
      rows: [
        row(2, 'u1', 'Foliover@2026'),
        row(3, 'u2', 'Foliover@2026'),
        row(4, 'taken', 'Never#Hashed1'),
        row(5, 'u3', 'Custom#12345'),
        row(6, 'u4', 'Foliover@2026'),
        { ...row(7, 'u5', 'Skipped#1234'), deptCode: '' },
        row(8, 'u6', 'Short#1'),
      ],
    });

    expect(result).toMatchObject({ total: 7, imported: 4 });
    expect(result.failedRows).toEqual([
      { rowNo: 4, username: 'taken', reason: '账号已存在' },
      { rowNo: 7, username: 'u5', reason: '账号、姓名、部门或行业缺失' },
      { rowNo: 8, username: 'u6', reason: '初始密码至少 8 位' },
    ]);
    // 默认口令算一次，自定义口令算一次；已存在、缺必填项与口令太短的行不算。
    expect(hashed).toEqual(['Foliover@2026', 'Custom#12345']);
    expect(created).toEqual([
      { username: 'u1', passwordHash: 'hash#1' },
      { username: 'u2', passwordHash: 'hash#1' },
      { username: 'u3', passwordHash: 'hash#2' },
      { username: 'u4', passwordHash: 'hash#1' },
    ]);
    // 仍是每行一个事务，一行失败不影响其他行。
    expect(recorded.transactions).toBe(4);
    expect(recorded.audits).toHaveLength(4);
  });
});

describe('importUsersFromExcel', () => {
  test('rejects a non-xlsx file before parsing it', async () => {
    let parsed = false;
    const ctx = ctxWith({
      parseUserImportWorkbook: async () => {
        parsed = true;
        return [];
      },
    });
    const err = await domainError(importUsersFromExcel(ctx, { file: xlsx('人员.csv') }));
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.message).toBe('仅支持 .xlsx 格式的人员导入表');
    expect(parsed).toBe(false);
  });

  test('passes the parsed rows on to the import', async () => {
    const ctx = ctxWith({
      parseUserImportWorkbook: async () => [
        {
          rowNo: 2,
          username: '',
          displayName: '',
          deptCode: '',
          industryCode: '',
          platformRole: 'USER',
          isExpert: false,
          initPassword: 'x',
        },
      ],
    });
    // 这一行缺必填项，不会碰仓储，正好验证解析结果进入了导入流程。
    const result = await importUsersFromExcel(ctx, { file: xlsx('人员.xlsx') });
    expect(result).toMatchObject({ imported: 0, failedRows: [{ rowNo: 2 }] });
  });
});

describe('runRubricCopilot', () => {
  const schema = { version: 'draft' } as unknown as HybridRubricSchemaDTO;
  const request: RubricCopilotRequest = {
    jobTargetId: 'rv-1',
    baselineId: 'rb-1',
    baseRevision: 4,
    message: '把及格线调到 70',
    historyMessages: [],
    currentSchemaJson: schema,
    currentSopMarkdown: '# 当前 SOP',
    preSnapshot: { schemaJson: schema, sopMarkdown: '# 当前 SOP' },
  };

  test('keeps the current draft when the AI gives no new one', async () => {
    const stages: string[] = [];
    const ctx = ctxWith({
      runRubricCopilot: async (input: {
        actorId: string;
        traceId: string;
        onStageProgress?: (stage: string) => void;
      }) => {
        expect(input.actorId).toBe('admin-1');
        expect(input.traceId).toBe('t-1');
        // AI 调整的追溯记录挂在基线上
        expect((input as { rubricId?: string }).rubricId).toBe('rb-1');
        input.onStageProgress?.('CALLING_MODEL');
        return {
          status: 'DEGRADED',
          traceRecordId: 'trace-9',
          assistantMessage: '没有改动',
          appliedTools: [],
          errors: ['缺少评估项'],
        };
      },
    });
    const result = await runRubricCopilot(ctx, request, (stage) => stages.push(stage));
    expect(stages).toEqual(['CALLING_MODEL']);
    expect(result).toMatchObject({
      status: 'DEGRADED',
      traceRecordId: 'trace-9',
      schemaJson: schema,
      sopMarkdown: '# 当前 SOP',
      preSnapshot: request.preSnapshot,
      errors: ['缺少评估项'],
      // 页面采纳时按发起时的修订号保存，期间基线被改过会得到版本冲突
      baseRevision: 4,
    });
    expect(Array.isArray(result.formulaErrors)).toBe(true);
  });

  test('模型都调用失败时按失败结束，不把原样的评分模型当作调整结果交回', async () => {
    const ctx = ctxWith({
      runRubricCopilot: async () => ({
        status: 'FAILED',
        traceRecordId: 'trace-11',
        assistantMessage: '',
        appliedTools: [],
        errors: ['模型调用失败：「主模型」超时（60 秒内没有响应）'],
      }),
    });
    const err = await domainError(runRubricCopilot(ctx, request));
    expect(err.code).toBe('MODEL_GATEWAY_ERROR');
    expect(err.message).toBe('AI 调整失败：模型调用失败：「主模型」超时（60 秒内没有响应）');
  });

  test('returns the AI draft when there is one', async () => {
    const next = { version: 'next' } as unknown as HybridRubricSchemaDTO;
    const ctx = ctxWith({
      runRubricCopilot: async () => ({
        status: 'SUCCEEDED',
        traceRecordId: 'trace-10',
        assistantMessage: '已调整',
        output: { schemaJson: next, sopMarkdown: '# 新 SOP' },
        appliedTools: ['set_pass_line'],
        errors: [],
      }),
    });
    const result = await runRubricCopilot(ctx, request);
    expect(result.schemaJson).toBe(next);
    expect(result.sopMarkdown).toBe('# 新 SOP');
    expect(result.appliedTools).toEqual(['set_pass_line']);
  });
});
