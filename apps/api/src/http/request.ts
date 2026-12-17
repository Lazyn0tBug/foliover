/**
 * 读取并校验请求内容：JSON 请求体、上传表单、查询参数、路径参数一律经过 zod（一致性检查第 10 条），
 * 以及上传文件的读取与大小限制。路由里不要直接调用 c.req.json / query / param / parseBody。
 */
import { z } from 'zod';
import { DomainError } from '../../../../packages/domain/src/common/errors.ts';
import { PathId, PathText } from '../../../../packages/contracts/src/requests.ts';
import type { AppContext } from './context.ts';

function toValidationError(error: z.ZodError, where: string): DomainError {
  const issues = error.issues.map((i) => ({
    path: i.path.map(String).join('.') || where,
    message: i.message,
  }));
  const first = issues[0];
  const message = first
    ? first.path === where
      ? first.message
      : `${first.path}：${first.message}`
    : '请求参数无效';
  return new DomainError('VALIDATION_ERROR', message, 400, { issues });
}

/** 讀取 JSON 請求體並用 zod 檢查；空請求體視為 {}，不合法時回 400。 */
export async function parseJsonBody<S extends z.ZodType>(
  c: AppContext,
  schema: S,
): Promise<z.output<S>> {
  const raw = await c.req.text();
  let data: unknown = {};
  if (raw && raw.trim()) {
    try {
      data = JSON.parse(raw);
    } catch {
      throw new DomainError('VALIDATION_ERROR', '请求体 JSON 格式无效');
    }
  }
  const result = schema.safeParse(data);
  if (!result.success) {
    throw toValidationError(result.error, 'body');
  }
  return result.data;
}

/** 用 zod 檢查上傳表單中的文字欄位。 */
export function parseFormFields<S extends z.ZodType>(
  fields: Record<string, string>,
  schema: S,
): z.output<S> {
  const result = schema.safeParse(fields);
  if (!result.success) {
    throw toValidationError(result.error, 'form');
  }
  return result.data;
}

/** 用 zod 檢查查詢參數，並把字串轉成實際型別。 */
export function parseQuery<S extends z.ZodType>(c: AppContext, schema: S): z.output<S> {
  const result = schema.safeParse(c.req.query());
  if (!result.success) {
    throw toValidationError(result.error, 'query');
  }
  return result.data;
}

/**
 * 读取路径上的编号并用 zod 检查。系统里的编号都是 UUID，格式不对的编号当作“不存在”回 404，
 * 与查不到记录时一致，也避免 PostgreSQL 的 uuid 列报错。
 */
export function pathId(c: AppContext, name: keyof typeof PathId): string {
  const result = PathId[name].schema.safeParse(c.req.param(name));
  if (!result.success) {
    throw new DomainError('NOT_FOUND', `${PathId[name].label}不存在`, 404);
  }
  return result.data;
}

/** 读取路径上的编码（字典类型、配置键等非编号参数）并用 zod 检查，不合法回 400。 */
export function pathText(c: AppContext, name: keyof typeof PathText): string {
  const result = PathText[name].safeParse(c.req.param(name));
  if (!result.success) throw toValidationError(result.error, name);
  return result.data;
}

export async function readUploadedFile(
  c: AppContext,
  maxBytes: number,
): Promise<{ file: File | null; buffer: Buffer | null; fields: Record<string, string> }> {
  const body = await c.req.parseBody();
  const fields: Record<string, string> = {};
  let pickedFile: File | null = null;

  for (const [k, v] of Object.entries(body)) {
    if (typeof v === 'string') {
      fields[k] = v;
    } else if (
      v &&
      typeof v === 'object' &&
      'arrayBuffer' in v &&
      typeof v.arrayBuffer === 'function'
    ) {
      if (k === 'file' || !pickedFile) {
        pickedFile = v as File;
      }
    }
  }

  if (!pickedFile) {
    return { file: null, buffer: null, fields };
  }

  const tooLarge = () =>
    new DomainError(
      'PAYLOAD_TOO_LARGE',
      `上传文件超出大小限制（${Math.floor(maxBytes / (1024 * 1024))} MB）`,
    );
  if (pickedFile.size > maxBytes) throw tooLarge();

  const buffer = Buffer.from(await pickedFile.arrayBuffer());
  if (buffer.length > maxBytes) throw tooLarge();

  return { file: pickedFile, buffer, fields };
}
