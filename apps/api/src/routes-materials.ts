/** 项目材料：资料的列表、提供、清理与下载（DOC-05 §3.4a）。 */
import type { Hono } from 'hono';
import { Req, UploadFields } from '../../../packages/contracts/src/requests.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import {
  downloadMaterial,
  listProjectMaterials,
  provideMaterial,
  removeMaterial,
} from '../../../packages/application/src/materials.ts';
import { materialFileMaxBytes } from './body-limits.ts';
import type { AppEnv } from './http/context.ts';
import { parseFormFields, parseJsonBody, pathId, readUploadedFile } from './http/request.ts';
import { sendError, sendOk } from './http/responses.ts';
import { authSessionMiddleware } from './http/session.ts';
import { useCaseContext } from './http/use-case.ts';

export function registerMaterialRoutes(app: Hono<AppEnv>, repos: RepositoryContext): void {
  const requireAuth = authSessionMiddleware(repos);

  app.get('/projects/:projectId/materials', requireAuth, async (c) => {
    try {
      return sendOk(
        c,
        await listProjectMaterials(useCaseContext(c, repos), { projectId: pathId(c, 'projectId') }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  /** 提供资料：multipart，文件在 file 字段；链接时不带文件。 */
  app.post('/projects/:projectId/materials', requireAuth, async (c) => {
    try {
      const { file, buffer, fields } = await readUploadedFile(c, await materialFileMaxBytes(repos));
      const parsed = parseFormFields(fields, UploadFields.provideMaterial);
      return sendOk(
        c,
        await provideMaterial(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          fields: parsed,
          file: file && buffer ? { name: file.name, content: buffer } : null,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.post('/projects/:projectId/materials/:materialId/remove', requireAuth, async (c) => {
    try {
      const body = await parseJsonBody(c, Req.removeMaterial);
      return sendOk(
        c,
        await removeMaterial(useCaseContext(c, repos), {
          projectId: pathId(c, 'projectId'),
          materialId: pathId(c, 'materialId'),
          body,
        }),
      );
    } catch (err) {
      return sendError(c, err);
    }
  });

  app.get('/projects/:projectId/materials/:materialId/file', requireAuth, async (c) => {
    try {
      const { fileName, mimeType, content } = await downloadMaterial(useCaseContext(c, repos), {
        projectId: pathId(c, 'projectId'),
        materialId: pathId(c, 'materialId'),
      });
      return new Response(content as Uint8Array<ArrayBuffer>, {
        status: 200,
        headers: {
          'Content-Type': mimeType,
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Content-Length': String(content.length),
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      return sendError(c, err);
    }
  });
}
