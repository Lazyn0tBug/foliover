import { describe, expect, test } from 'bun:test';
import type { UseCaseContext } from '../src/context.ts';
import {
  runReviewRubricCopilot,
  type ReviewRubricCopilotRequest,
} from '../src/review-rubric-import.ts';
import { assertXlsxUpload } from '../src/uploads.ts';
import { importUsersFromExcel } from '../src/users.ts';
import { DomainError } from '../../domain/src/common/errors.ts';
import type { HybridRubricSchemaDTO } from '../../rubric-core/src/index.ts';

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

describe('runReviewRubricCopilot', () => {
  const schema = { version: 'draft' } as unknown as HybridRubricSchemaDTO;
  const request: ReviewRubricCopilotRequest = {
    reviewId: 'rv-1',
    rubricId: 'r-1',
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
        input.onStageProgress?.('CALLING_MODEL');
        return {
          status: 'FAILED',
          traceRecordId: 'trace-9',
          assistantMessage: '模型不可用',
          appliedTools: [],
          errors: ['timeout'],
        };
      },
    });
    const result = await runReviewRubricCopilot(ctx, request, (stage) => stages.push(stage));
    expect(stages).toEqual(['CALLING_MODEL']);
    expect(result).toMatchObject({
      status: 'FAILED',
      traceRecordId: 'trace-9',
      schemaJson: schema,
      sopMarkdown: '# 当前 SOP',
      preSnapshot: request.preSnapshot,
      errors: ['timeout'],
    });
    expect(Array.isArray(result.formulaErrors)).toBe(true);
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
    const result = await runReviewRubricCopilot(ctx, request);
    expect(result.schemaJson).toBe(next);
    expect(result.sopMarkdown).toBe('# 新 SOP');
    expect(result.appliedTools).toEqual(['set_pass_line']);
  });
});
