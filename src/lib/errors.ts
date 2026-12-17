// 前端的错误提示文案。界面上一律从这里取 errorMessage，不直接用 packages/domain 的版本：
// 服务端故障（5xx）和网络失败会在提示后附上追踪号，用户反馈时报这个号就能在服务端日志里找到那次请求。
import { errorMessage as baseErrorMessage } from '../../packages/domain/src/common/errors.ts';
import { ApiError } from './api.ts';

/** 界面上显示的追踪号长度：取前 8 位，够在日志里按前缀检索，又不会让提示太长。 */
export const SHORT_TRACE_ID_LENGTH = 8;

export function shortTraceId(traceId: string): string {
  return traceId.slice(0, SHORT_TRACE_ID_LENGTH);
}

/** 在提示后附上追踪号；没有追踪号时原样返回。 */
export function withTraceId(message: string, traceId: string | null | undefined): string {
  return traceId ? `${message}（追踪号 ${shortTraceId(traceId)}）` : message;
}

/** 这个错误是否值得让用户报给管理员：服务端故障或网络失败；业务校验类（4xx）提示本身已说明原因。 */
export function isReportableApiError(err: unknown): err is ApiError {
  return err instanceof ApiError && (err.httpStatus === 0 || err.httpStatus >= 500);
}

/**
 * 取一句话的错误提示。与 packages/domain 的 errorMessage 相同，
 * 另外对服务端故障和网络失败附上追踪号。
 */
export function errorMessage(err: unknown, fallback?: string): string {
  const message = baseErrorMessage(err, fallback);
  return isReportableApiError(err) ? withTraceId(message, err.traceId) : message;
}
