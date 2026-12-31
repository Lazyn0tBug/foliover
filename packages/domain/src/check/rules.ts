/**
 * 检查领域规则与推出值（DOC-02 §7.1、§7.2、§8.4）。
 */
import { DomainError } from '../common/errors.ts';
import type { CheckRecord, CheckRound, EvaluationItem, OutcomeEntry } from './types.ts';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const CODE_RE = /^[A-Z0-9_]{1,64}$/;

/** 校验并规范化评价项定义 */
export function normalizeEvaluationItem(input: {
  code: string;
  name: string;
  options: readonly string[];
  sortOrder?: number;
  isActive?: boolean;
}): {
  code: string;
  name: string;
  options: string[];
  sortOrder: number;
  isActive: boolean;
} {
  const code = input.code.trim().toUpperCase();
  if (!CODE_RE.test(code)) {
    throw new DomainError('VALIDATION_ERROR', '评价项编码须为 1~64 位大写字母、数字或下划线');
  }
  const name = input.name.trim();
  if (!name || name.length > 128) {
    throw new DomainError('VALIDATION_ERROR', '评价项名称不能为空且不超过 128 字');
  }
  const options = [...new Set(input.options.map((o) => o.trim()).filter(Boolean))];
  if (options.length === 0) {
    throw new DomainError('VALIDATION_ERROR', '评价项至少需要一个可选取值');
  }
  const sortOrder =
    typeof input.sortOrder === 'number' && Number.isInteger(input.sortOrder) && input.sortOrder >= 1
      ? input.sortOrder
      : 1;
  return { code, name, options, sortOrder, isActive: input.isActive !== false };
}

/** 校验月份格式 YYYY-MM，并检查同一月报检查内不重复（不变量 13） */
export function assertMonthlyRoundMonth(
  month: string | null | undefined,
  existingRounds: readonly Pick<CheckRound, 'month'>[],
): string {
  const trimmed = (month ?? '').trim();
  if (!MONTH_RE.test(trimmed)) {
    throw new DomainError('VALIDATION_ERROR', '月报月份格式须为 YYYY-MM（例如 2026-12）');
  }
  if (existingRounds.some((r) => r.month === trimmed)) {
    throw new DomainError('INVALID_STATE_TRANSITION', `月份 ${trimmed} 已有月报检查轮次`);
  }
  return trimmed;
}

/** 校验评价项取值是否均在启用评价项的可选值内 */
export function normalizeCheckResults(
  results: Record<string, string> | undefined,
  items: readonly EvaluationItem[],
): Record<string, string> {
  const active = items.filter((i) => i.isActive);
  const byCode = new Map(active.map((i) => [i.code, i]));
  const out: Record<string, string> = {};
  for (const [rawCode, rawVal] of Object.entries(results ?? {})) {
    const code = rawCode.trim().toUpperCase();
    const item = byCode.get(code);
    if (!item) {
      throw new DomainError('VALIDATION_ERROR', `评价项「${rawCode}」不存在或已停用`);
    }
    const val = String(rawVal ?? '').trim();
    if (!val) continue;
    if (!item.options.includes(val)) {
      throw new DomainError(
        'VALIDATION_ERROR',
        `评价项「${item.name}」的取值须为：${item.options.join('、')}`,
      );
    }
    out[code] = val;
  }
  return out;
}

/** 校验成果检查的约定成果条目 */
export function normalizeOutcomeEntries(
  entries: readonly OutcomeEntry[] | undefined,
): OutcomeEntry[] {
  const out: OutcomeEntry[] = [];
  for (const e of entries ?? []) {
    const category = String(e.category ?? '').trim();
    if (!category) {
      throw new DomainError('VALIDATION_ERROR', '成果类别不能为空');
    }
    const agreedCount = Number(e.agreedCount);
    const completedCount = Number(e.completedCount);
    if (!Number.isInteger(agreedCount) || agreedCount < 0) {
      throw new DomainError('VALIDATION_ERROR', `「${category}」的约定数须为非负整数`);
    }
    if (!Number.isInteger(completedCount) || completedCount < 0) {
      throw new DomainError('VALIDATION_ERROR', `「${category}」的完成数须为非负整数`);
    }
    const note = typeof e.note === 'string' && e.note.trim() ? e.note.trim() : null;
    out.push({ category, agreedCount, completedCount, note });
  }
  return out;
}

/**
 * 初验测试项目的当前结果（DOC-02 §7.1）：
 * 取该项目在最新一轮中的检查记录，所有启用评价项（如静态测试、动态测试）均为「通过」才为 PASSED。
 */
export function acceptanceTestProjectResult(
  records: readonly (Pick<CheckRecord, 'results'> & { seq: number })[],
  activeItems: readonly Pick<EvaluationItem, 'code'>[],
  passValue = '通过',
): 'PASSED' | 'FAILED' {
  const last = [...records].sort((a, b) => a.seq - b.seq).at(-1);
  if (!last || activeItems.length === 0) return 'FAILED';
  return activeItems.every((item) => last.results[item.code] === passValue) ? 'PASSED' : 'FAILED';
}

/** 检查每个月报检查的月份是否唯一（用于不变量核对） */
export function duplicateCheckMonths(
  rounds: readonly { taskId: string; month: string | null }[],
): string[] {
  const seen = new Set<string>();
  const dup: string[] = [];
  for (const r of rounds) {
    if (!r.month) continue;
    const key = `${r.taskId}/${r.month}`;
    if (seen.has(key)) dup.push(r.month);
    seen.add(key);
  }
  return dup;
}

/** 月报检查范围判定：已立项且处于运行中的有效项目（直到已交付或研发中止结束） */
export function isInMonthlyCheckScope(progress: {
  outcome: string;
  stageCode: string | null;
}): boolean {
  if (progress.outcome !== 'ONGOING') return false;
  return (
    progress.stageCode === 'DAILY' ||
    progress.stageCode === 'INITIAL_ACCEPTANCE' ||
    progress.stageCode === 'FINAL_ACCEPTANCE' ||
    progress.stageCode === 'DELIVERY'
  );
}
