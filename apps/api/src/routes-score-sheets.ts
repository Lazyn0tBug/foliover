import type { Hono } from 'hono';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  downloadScoreSheetFile,
  exportScoreSheetTemplate,
  uploadScoreSheet,
} from '../../../packages/application/src/executions/score-sheet.ts';
import { uploadFileMaxBytes } from './body-limits.ts';
import type { AppEnv } from './http/context.ts';
import { pathId, readUploadedFile } from './http/request.ts';
import { sendError, sendOk } from './http/responses.ts';
import { authSessionMiddleware, requireCapability } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** 线下统一打分表：导出模板、上传拆分与下载原件。 */
export function registerScoreSheetRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get(
    '/executions/:execId/score-sheet/template',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        const { fileName, workbook } = await exportScoreSheetTemplate(useCaseContext(c, repos), {
          execId: pathId(c, 'execId'),
        });
        return new Response(workbook, {
          status: 200,
          headers: {
            'Content-Type': XLSX_MIME,
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
            'Content-Length': String(workbook.length),
          },
        });
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.post(
    '/executions/:execId/score-sheet/upload',
    requireAuth,
    requireCapability('EXECUTION_ORCHESTRATE'),
    async (c) => {
      try {
        const { file, buffer } = await readUploadedFile(c, await uploadFileMaxBytes(repos));
        return sendOk(
          c,
          await uploadScoreSheet(useCaseContext(c, repos), {
            execId: pathId(c, 'execId'),
            file: file && buffer ? { name: file.name, content: buffer } : null,
          }),
        );
      } catch (err) {
        return sendError(c, err);
      }
    },
  );

  app.get('/executions/:execId/score-sheet/file', requireAuth, async (c) => {
    try {
      const { fileName, content } = await downloadScoreSheetFile(useCaseContext(c, repos), {
        execId: pathId(c, 'execId'),
      });
      return new Response(new Uint8Array(content), {
        status: 200,
        headers: {
          'Content-Type': XLSX_MIME,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Content-Length': String(content.byteLength),
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });
}
