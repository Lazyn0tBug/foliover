/**
 * 检查的推出值、不变量与动作（DOC-02 §7、§8.4）：月报检查、初验测试、成果检查。
 */
import type { ActionDef, LogicDef } from '../kernel.ts';
import { at, block, listOf, p, ref, shape, str, warn, type Facts } from '../define.ts';

const DOMAIN = 'packages/domain/src/check/rules.ts';
const APP = 'packages/application/src/checks/checks.ts';
const APP_CONFIRM = 'packages/application/src/checks/confirmations.ts';

export interface TestRoundRecord {
  seq: number;
  /** 评价项编码 → 取值，初验测试为静态、动态测试的通过或未通过 */
  results: Readonly<Record<string, string>>;
}

/** 初验测试的结果：最近一轮每个评价项都通过即全部通过；还没有记录为未通过 */
export function acceptanceTestResult(
  records: readonly TestRoundRecord[],
  itemCodes: readonly string[],
  passValue = '通过',
): 'PASSED' | 'FAILED' {
  const last = [...records].sort((a, b) => a.seq - b.seq).at(-1);
  if (!last || itemCodes.length === 0) return 'FAILED';
  return itemCodes.every((code) => last.results[code] === passValue) ? 'PASSED' : 'FAILED';
}

/** 每个月报检查每月至多一个检查轮次：返回重复的月份 */
export function duplicateMonths(
  rounds: readonly { checkId: string; month: string | null }[],
): string[] {
  const seen = new Set<string>();
  const dup: string[] = [];
  for (const r of rounds) {
    if (!r.month) continue;
    const key = `${r.checkId}/${r.month}`;
    if (seen.has(key)) dup.push(r.month);
    seen.add(key);
  }
  return dup;
}

export const checkLogic: LogicDef[] = [
  {
    name: 'checkItemResult',
    label: '检查项的结果',
    kind: 'DERIVED',
    on: ['CheckItem', 'CheckRecord', 'EvaluationItem'],
    docRef: 'DOC-02 §7.1',
    implStatus: 'IMPLEMENTED',
    rule: '初验测试：最近一轮静态、动态都通过即全部通过；月报检查逐月列出；成果检查逐项列出约定数与完成数。',
    implementedBy: at(DOMAIN, 'acceptanceTestProjectResult'),
  },
  {
    name: 'monthlyRoundUnique',
    label: '每个月报检查每月至多一个检查轮次',
    kind: 'INVARIANT',
    on: ['CheckRound'],
    docRef: 'DOC-02 §7.2 第 13 条',
    implStatus: 'IMPLEMENTED',
    rule: '同一个月报检查，同一月份只有一个检查轮次。',
    implementedBy: at(DOMAIN, 'duplicateCheckMonths'),
  },
];

export const checkActions: ActionDef<Facts>[] = [
  {
    name: 'openCheckRound',
    label: '开始检查轮次',
    on: 'CheckRound',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.4',
    implStatus: 'IMPLEMENTED',
    params: {
      checkId: p('检查', ref('Check'), true, 'BIZ_ADMIN'),
      month: p('月份', str, false, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('monthFree', '月报检查当月还没有轮次', 'IMPLEMENTED'),
      block('retestNeeded', '复测时上一轮有未通过的项目', 'IMPLEMENTED'),
      warn('hasDailyProjects', '当月有处在月报检查范围内的项目', 'IMPLEMENTED'),
    ],
    effects: ['检查轮次，范围内每个项目一条检查记录'],
    audit: '记录发起人、时间与轮次',
    implementedBy: [at(APP, 'openCheckRound')],
  },
  {
    name: 'recordCheck',
    label: '记录检查结果',
    on: 'CheckRecord',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.4',
    implStatus: 'IMPLEMENTED',
    params: {
      recordId: p('检查记录', ref('CheckRecord'), true, 'BIZ_ADMIN'),
      results: p('各评价项结果', shape('评价项编码与取值'), false, 'BIZ_ADMIN'),
      outcomeEntries: p('约定成果', listOf(shape('成果类别、约定数、完成数')), false, 'BIZ_ADMIN'),
      note: p('说明', str, false, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('roundOpen', '轮次进行中', 'IMPLEMENTED'),
      block('valuesAllowed', '结果取评价项的值', 'IMPLEMENTED'),
    ],
    effects: ['检查记录已评价'],
    audit: '记录评价人、时间与结果',
    implementedBy: [at(APP, 'recordCheckResult')],
  },
  {
    name: 'confirmCheck',
    label: '确认检查',
    on: 'Confirmation',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.4',
    implStatus: 'IMPLEMENTED',
    params: {
      targetId: p('检查轮次或检查项', str, true, 'BIZ_ADMIN'),
      materialIds: p('依据材料', listOf(ref('Material')), true, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('testAllPassed', '初验测试确认时最近一轮全部通过', 'IMPLEMENTED'),
      warn('reportsSubmitted', '月报都已提交，未提交的记为未提交', 'IMPLEMENTED'),
    ],
    effects: ['检查轮次或检查项的确认登记'],
    audit: '记录登记人、时间与对象',
    implementedBy: [
      at(APP_CONFIRM, 'confirmMonthlyRound'),
      at(APP_CONFIRM, 'confirmProjectCheck'),
    ],
  },
];
