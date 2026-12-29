// 请求体大小限制：在读取请求体之前拒绝过大的请求，避免把几百 MB 的数据读进内存再报错。
// 三层：Bun.serve 的 maxRequestBodySize（进程硬上限）→ 本中间件（按类型区分 JSON 与上传）
// → readUploadedFile 按管理员配置的单文件上限再检查一次。
import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { DomainError } from '../../../packages/domain/src/common/errors.ts';
import type { RepositoryContext } from '../../../packages/domain/src/ports/repository-context.ts';
import { readEnv } from '../../../packages/infrastructure/src/env.ts';
import type { AppEnv } from './http/context.ts';
import { sendError } from './http/responses.ts';
import { getSysConfigValue } from './http/use-case.ts';
import { materialFileLimits } from '../../../packages/application/src/materials.ts';

const MB = 1024 * 1024;

/** JSON 请求体上限：评分模型等最大的 JSON 也远小于它。 */
export const JSON_BODY_MAX_BYTES = 5 * MB;

/** multipart 除文件外的开销（分隔符、表单字段）。 */
const MULTIPART_OVERHEAD_BYTES = 1 * MB;

/** upload.maxSizeMb 的兜底默认值（MB）：sys_config 未配置或无效时使用，与种子数据一致。 */
const DEFAULT_UPLOAD_MAX_MB = 50;

/** 单个请求体的硬上限（字节），也用作 Bun.serve 的 maxRequestBodySize。 */
export function requestBodyMaxBytes(): number {
  return readEnv().MAX_REQUEST_BODY_MB * MB;
}

function tooLarge(maxBytes: number, what: string): DomainError {
  return new DomainError(
    'PAYLOAD_TOO_LARGE',
    `${what}超出大小限制（${Math.floor(maxBytes / MB)} MB）`,
  );
}

/**
 * 按请求类型限制请求体：multipart（上传）按进程硬上限，其余（JSON 等）按 JSON_BODY_MAX_BYTES。
 * Content-Length 已知时直接拒绝；分块传输时边读边计，超出即停。
 */
export function createBodyLimit(): MiddlewareHandler<AppEnv> {
  const uploadMax = requestBodyMaxBytes();
  const uploadLimit = bodyLimit({
    maxSize: uploadMax,
    onError: (c) => sendError(c, tooLarge(uploadMax, '上传内容')),
  });
  const jsonLimit = bodyLimit({
    maxSize: JSON_BODY_MAX_BYTES,
    onError: (c) => sendError(c, tooLarge(JSON_BODY_MAX_BYTES, '请求内容')),
  });
  return (c, next) => {
    const type = c.req.header('content-type') ?? '';
    return type.toLowerCase().startsWith('multipart/form-data')
      ? uploadLimit(c, next)
      : jsonLimit(c, next);
  };
}

/**
 * 单个上传文件的上限（字节）：取管理员配置 upload.maxSizeMb（默认 50），
 * 但不超过请求体硬上限减去 multipart 开销。
 */
export async function uploadFileMaxBytes(repos: RepositoryContext): Promise<number> {
  const configured = await getSysConfigValue<number>(
    repos,
    'upload.maxSizeMb',
    DEFAULT_UPLOAD_MAX_MB,
  );
  const mb =
    typeof configured === 'number' && Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_UPLOAD_MAX_MB;
  return Math.min(Math.floor(mb * MB), requestBodyMaxBytes() - MULTIPART_OVERHEAD_BYTES);
}

/**
 * 单个资料文件的上限（字节）：取系统参数 material.maxSizeMb（默认 50），
 * 但不超过请求体硬上限减去 multipart 开销；更大的文件请以链接提交。
 */
export async function materialFileMaxBytes(repos: RepositoryContext): Promise<number> {
  const { maxSizeMb } = await materialFileLimits(repos);
  return Math.min(Math.floor(maxSizeMb * MB), requestBodyMaxBytes() - MULTIPART_OVERHEAD_BYTES);
}
