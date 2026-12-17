/**
 * 请求体·前端错误回报（routes-client-errors.ts）。
 */
import { z } from 'zod';
import { clipped } from './fields.ts';

export const clientErrorRequests = {
  /**
   * 前端未捕获的错误。文本过长时截断而不是拒绝，避免丢掉回报；
   * 单个字段上限 20000 字符，防止超大请求体。
   */
  clientError: z.object({
    kind: z.enum(['render', 'error', 'unhandledrejection'], { error: '错误类型无效' }),
    message: clipped(500),
    stack: clipped(4000).optional(),
    componentStack: clipped(4000).optional(),
    /** 出错时的页面路径（不含查询参数）。 */
    path: clipped(300).optional(),
    /** 若错误来自某次接口请求：那次请求的追踪号与错误码。 */
    apiTraceId: clipped(64).optional(),
    apiCode: clipped(64).optional(),
  }),
} as const;
