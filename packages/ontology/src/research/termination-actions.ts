/**
 * 研发中止的登记与撤销（DOC-02 §8.2）：评审结果不决定结局，业务管理员根据评审意见与规则判断后登记；
 * 由 actions.ts 并入项目集与任务的动作。
 */
import type { ActionDef } from '../kernel.ts';
import { at, block, listOf, p, ref, str, type Facts } from '../define.ts';

const APP = 'packages/application/src';
const DOMAIN = 'packages/domain/src';

export const terminationActions: ActionDef<Facts>[] = [
  {
    name: 'registerTermination',
    label: '登记研发中止',
    on: 'ProjectTermination',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
      reason: p('中止原因', str, true, 'BIZ_ADMIN'),
      materialIds: p('依据资料', listOf(ref('Material')), false, 'BIZ_ADMIN'),
    },
    preconditions: [
      block('afterInitiation', '项目在日常管理、初验或终验，结局为进行中', 'IMPLEMENTED'),
      block('notScoring', '项目没有正在打分的评审', 'IMPLEMENTED'),
      block('notTerminated', '项目没有登记研发中止', 'IMPLEMENTED'),
    ],
    effects: [
      '项目的结局为研发中止',
      '筹备中的那一轮作废，没有结论的评审项关闭',
      '项目移出还没有开始的任务，不再进入之后开始的任务',
      '项目人员收到通知',
    ],
    audit: '记录登记人、时间、原因与依据资料',
    implementedBy: [
      at(`${APP}/termination.ts`, 'registerTermination'),
      at(`${DOMAIN}/research/termination.ts`, 'planTermination'),
    ],
  },
  {
    name: 'revokeTermination',
    label: '撤销研发中止',
    on: 'ProjectTermination',
    actor: 'BIZ_ADMIN',
    docRef: 'DOC-02 §8.2',
    implStatus: 'IMPLEMENTED',
    params: {
      projectId: p('项目', ref('Project'), true, 'BIZ_ADMIN'),
      reason: p('撤销原因', str, true, 'BIZ_ADMIN'),
    },
    preconditions: [block('terminated', '项目登记了研发中止', 'IMPLEMENTED')],
    effects: [
      '新增一条撤销的登记，原登记为已更正，项目的结局回到进行中',
      '关闭的评审项按其轮次重新推出状态，移出的任务把本项目放回',
      '项目人员收到通知',
    ],
    audit: '记录撤销人、时间与原因',
    implementedBy: [
      at(`${APP}/termination.ts`, 'revokeTermination'),
      at(`${DOMAIN}/research/termination.ts`, 'planTerminationRevocation'),
    ],
  },
];
