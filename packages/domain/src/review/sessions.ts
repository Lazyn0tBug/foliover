/**
 * 评审会与日程（DOC-02 §4.3、§6.2）：评审会是评审的一场会议或一次组织，只登记线下已经安排好的。
 * 一个评审可以有多场，再评另记一场。每场记参加的项目，每个项目一条日程；排进日程的项目才能开评，
 * 开评时这一次评审记到日程上，成绩仍记在评审上。取消日程即更新日程，日程保留，用于计划与实际对照。
 * 日程的状态由它的那一次评审推出；一场的全部未取消的日程都已完成，这一场即已完成。
 */
import { DomainError } from '../common/errors.ts';
import type { ExecutionLifecycleStatus } from './types.ts';

export type SessionMode = 'OFFLINE' | 'ONLINE';
export const SESSION_MODES: readonly SessionMode[] = ['OFFLINE', 'ONLINE'];

export interface ReviewSession {
  id: string;
  reviewId: string;
  /** 一个评审内的序号：第几场 */
  seq: number;
  title: string;
  scheduledAt: string | null;
  mode: SessionMode | null;
  location: string | null;
  note: string | null;
  noticeSentAt: string | null;
  /** 通知发出后又改了时间、地点或日程，通知须重发 */
  noticeStale: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewSessionItem {
  id: string;
  sessionId: string;
  /** 评审项 */
  activityId: string;
  plannedAt: string | null;
  /** 在这一场开评的那一次评审 */
  executionId: string | null;
  /** 实际开评的时间 */
  startedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  createdBy: string;
  createdAt: string;
}

/** 日程的状态：已安排、进行中（开评后）、已完成（出分后）、已取消 */
export type SessionItemStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
/** 一场的状态：已安排、进行中、已完成 */
export type SessionStatus = 'SCHEDULED' | 'IN_PROGRESS' | 'DONE';

export const SESSION_ITEM_STATUS_LABELS: Record<SessionItemStatus, string> = {
  SCHEDULED: '已安排',
  IN_PROGRESS: '进行中',
  DONE: '已完成',
  CANCELLED: '已取消',
};
export const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  SCHEDULED: '已安排',
  IN_PROGRESS: '进行中',
  DONE: '已完成',
};

/** 日程的状态：取消的为已取消；还没有开评为已安排；打分中为进行中；出分后（作废也照旧）为已完成 */
export function sessionItemStatus(
  item: Pick<ReviewSessionItem, 'cancelledAt' | 'executionId'>,
  execution: { lifecycleStatus: ExecutionLifecycleStatus } | undefined,
): SessionItemStatus {
  if (item.cancelledAt) return 'CANCELLED';
  if (!item.executionId || !execution) return 'SCHEDULED';
  return execution.lifecycleStatus === 'COMPLETED' ? 'DONE' : 'IN_PROGRESS';
}

/** 一场的状态：未取消的日程都已完成为已完成；有一条进行中或已完成为进行中；否则已安排 */
export function sessionStatus(itemStatuses: readonly SessionItemStatus[]): SessionStatus {
  const live = itemStatuses.filter((s) => s !== 'CANCELLED');
  if (live.length > 0 && live.every((s) => s === 'DONE')) return 'DONE';
  if (live.some((s) => s === 'IN_PROGRESS' || s === 'DONE')) return 'IN_PROGRESS';
  return 'SCHEDULED';
}

/** 等待开评的日程：没有取消，也还没有记上一次评审 */
export const isOpenItem = (item: Pick<ReviewSessionItem, 'cancelledAt' | 'executionId'>) =>
  !item.cancelledAt && !item.executionId;

const TEXT_MAX = 500;
function text(value: unknown, label: string, required: boolean, max = TEXT_MAX): string | null {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) {
    if (required) throw new DomainError('VALIDATION_ERROR', `请填写${label}`);
    return null;
  }
  if (v.length > max) throw new DomainError('VALIDATION_ERROR', `${label}不能超过 ${max} 字`);
  return v;
}

/** 评审会的各项（名称、时间、方式、地点、说明），校验并整理 */
export function normalizeSessionFields(body: {
  title?: unknown;
  scheduledAt?: unknown;
  mode?: unknown;
  location?: unknown;
  note?: unknown;
}): Partial<Pick<ReviewSession, 'title' | 'scheduledAt' | 'mode' | 'location' | 'note'>> {
  const out: Partial<Pick<ReviewSession, 'title' | 'scheduledAt' | 'mode' | 'location' | 'note'>> =
    {};
  if (body.title !== undefined) out.title = text(body.title, '评审会名称', true, 200)!;
  if (body.scheduledAt !== undefined) out.scheduledAt = normalizeTime(body.scheduledAt, '时间');
  if (body.mode !== undefined) {
    if (body.mode === null || body.mode === '') out.mode = null;
    else if (SESSION_MODES.includes(body.mode as SessionMode)) out.mode = body.mode as SessionMode;
    else throw new DomainError('VALIDATION_ERROR', '方式只能是线下或线上');
  }
  if (body.location !== undefined) out.location = text(body.location, '地点', false);
  if (body.note !== undefined) out.note = text(body.note, '说明', false, 2000);
  return out;
}

/** 时间：ISO 时间或空 */
export function normalizeTime(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) throw new DomainError('VALIDATION_ERROR', `${label}格式不对`);
  return d.toISOString();
}

/**
 * 把评审项排进一场：评审项属于这个评审，这一场还没有完成，
 * 评审项没有别的等待开评的日程，也没有正在打分的那一次。
 */
export function assertCanSchedule(params: {
  sessionStatus: SessionStatus;
  activity: { id: string; reviewId?: string | null; status: string };
  reviewId: string;
  openItemElsewhere: boolean;
  hasScoringRound: boolean;
}): void {
  const { activity } = params;
  if (activity.reviewId !== params.reviewId) {
    throw new DomainError('VALIDATION_ERROR', '只能安排本评审的评审项');
  }
  if (params.sessionStatus === 'DONE') {
    throw new DomainError('INVALID_STATE_TRANSITION', '这一场评审会已完成，不能再安排项目');
  }
  if (['PASSED', 'FAILED_FINAL', 'CLOSED'].includes(activity.status)) {
    throw new DomainError('INVALID_STATE_TRANSITION', '评审项已有结论或已关闭，不需要再安排');
  }
  if (params.openItemElsewhere) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      '这个项目已排在一场评审会里等待开评，请先取消那条日程',
    );
  }
  if (params.hasScoringRound) {
    throw new DomainError('INVALID_STATE_TRANSITION', '这个项目正在打分，出分后再安排下一场');
  }
}

/** 取消日程：已开评的不能取消，原因必填 */
export function planCancelItem(item: ReviewSessionItem, reason: unknown): { reason: string } {
  if (item.cancelledAt) throw new DomainError('INVALID_STATE_TRANSITION', '这条日程已经取消');
  if (item.executionId) {
    throw new DomainError('INVALID_STATE_TRANSITION', '这条日程已经开评，不能取消');
  }
  return { reason: text(reason, '取消原因', true)! };
}

/** 开评时找这个评审项等待开评的日程；没有就不能开评 */
export function requireOpenItem(items: readonly ReviewSessionItem[]): ReviewSessionItem {
  const open = items.filter(isOpenItem);
  if (open.length === 0) {
    throw new DomainError(
      'EXECUTION_NOT_READY',
      '这个项目还没有排进评审会，请先在评审的评审会里安排后再开评',
      409,
    );
  }
  return open[0]!;
}
